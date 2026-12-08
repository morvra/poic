import React, { useState, useEffect, useRef, useMemo, useCallback, useImperativeHandle, forwardRef } from 'react';
import { createPortal } from 'react-dom';
import { Card, CardType } from '../types';
import { formatTimeShort, formatTimestampByPattern, parseTitleAsLink } from '../utils';
import { CardRenderer } from './CardRenderer';
import { RelatedTile } from './RelatedTile';
import { Calendar, Save, X, Trash2, Clock, CheckCircle, Circle, AlertTriangle, FileText, Lightbulb, CheckSquare, BookOpen, Pin, ArrowRightFromLine, ExternalLink, Scissors, ArrowLeft, ChevronRight, Link2 } from 'lucide-react';

interface EditorProps {
  initialCard?: Card;
  allTitles: string[];
  allCards: Card[];
  availableStacks: string[];
  dateFormat: string;
  onSave: (card: Partial<Card>, shouldClose?: boolean) => void;
  onCancel: () => void;
  onDelete?: (id: string) => void;
  onNavigate: (term: string, e?: React.MouseEvent) => void;
  onMoveToSide?: () => void;
  backlinks?: Card[];
  navTrail?: { id: string; title: string }[];
  onTrailJump?: (id: string) => void;
  onCreateLinkedCard?: (data: { title: string; body: string; type: CardType; stacks: string[] }) => void;
  onRequestClose?: () => void;
  onSwipeNavigate?: (direction: 'next' | 'prev') => void;
}
export interface EditorHandle {
  flushSave: () => void;
  triggerClose: () => void;
}

// プレビュー上の選択テキストを、元の本文中の範囲に対応付ける（分割アシスト用）
const findBodyRange = (body: string, selectedText: string): { start: number; end: number } | null => {
  const needle = selectedText.trim();
  if (!needle) return null;

  // リンク・画像などの構文内は分割対象にしない
  const protectedSpans: Array<[number, number]> = [];
  const syntaxRegex = /\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)|\[[^\]]*\]\([^)]*\)/g;
  let m: RegExpExecArray | null;
  while ((m = syntaxRegex.exec(body)) !== null) {
    protectedSpans.push([m.index, m.index + m[0].length]);
  }
  const overlapsProtected = (start: number, end: number) =>
    protectedSpans.some(([s, e]) => start < e && end > s);

  // そのまま含まれる場合
  let from = 0;
  while (true) {
    const i = body.indexOf(needle, from);
    if (i < 0) break;
    if (!overlapsProtected(i, i + needle.length)) return { start: i, end: i + needle.length };
    from = i + 1;
  }

  // 空白の違いを吸収して探す（プレビューの描画では連続空白が畳まれることがある）
  const normalizeWithMap = (input: string) => {
    let normalized = '';
    const map: number[] = [];
    let prevWasSpace = true;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (/\s/.test(ch)) {
        if (!prevWasSpace) { normalized += ' '; map.push(i); prevWasSpace = true; }
      } else {
        normalized += ch; map.push(i); prevWasSpace = false;
      }
    }
    while (normalized.endsWith(' ')) { normalized = normalized.slice(0, -1); map.pop(); }
    return { normalized, map };
  };
  const { normalized: nBody, map } = normalizeWithMap(body);
  const nNeedle = normalizeWithMap(needle).normalized;
  if (!nNeedle) return null;
  let nFrom = 0;
  while (true) {
    const idx = nBody.indexOf(nNeedle, nFrom);
    if (idx < 0) return null;
    const start = map[idx];
    const end = map[idx + nNeedle.length - 1] + 1;
    if (!overlapsProtected(start, end)) return { start, end };
    nFrom = idx + 1;
  }
};

const TypeIcon = ({ type, className }: { type: CardType, className?: string }) => {
    switch (type) {
        case CardType.Record: return <FileText size={16} className={className} />;
        case CardType.Discovery: return <Lightbulb size={16} className={className} />;
        case CardType.GTD: return <CheckSquare size={16} className={className} />;
        case CardType.Reference: return <BookOpen size={16} className={className} />;
    }
};

export const Editor = forwardRef<EditorHandle, EditorProps>(({ 
  initialCard, 
  allTitles, 
  allCards, 
  availableStacks, 
  dateFormat, 
  onSave, 
  onCancel, 
  onDelete, 
  onNavigate, 
  onMoveToSide,
  backlinks = [],
  navTrail = [],
  onTrailJump,
  onCreateLinkedCard,
  onRequestClose,
  onSwipeNavigate
}, ref) => {
  // state
  const [type, setType] = useState<CardType>(initialCard?.type || CardType.Record);
  const [title, setTitle] = useState(initialCard?.title || '');
  const [body, setBody] = useState(initialCard?.body || '');
  const [dueDate, setDueDate] = useState<string>(
    initialCard?.dueDate ? new Date(initialCard.dueDate).toISOString().split('T')[0] : ''
  );
  const [createdAt, setCreatedAt] = useState<string>(
    initialCard?.createdAt 
        ? new Date(initialCard.createdAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) 
        : new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  );
  const [stacks, setStacks] = useState(initialCard?.stacks?.join(', ') || '');
  const [completed, setCompleted] = useState(initialCard?.completed || false);
  const [isPinned, setIsPinned] = useState<number | boolean | undefined>(initialCard?.isPinned);
  
  const [isEditingBody, setIsEditingBody] = useState(() => {
    if (!initialCard) return true;
    if (!initialCard.id) return true;
    if (initialCard.id.startsWith('new-')) return true;
    if (initialCard.id.startsWith('phantom-')) return true;
    return false;
  });
  const [initialCursorOffset, setInitialCursorOffset] = useState<number | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const readViewRef = useRef<HTMLDivElement>(null);
  const stackInputRef = useRef<HTMLInputElement>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMouseDownRef = useRef(false); 
  const savedScrollTop = useRef<number | null>(null);
  const prevCardIdRef = useRef<string | undefined>(initialCard?.id);
  // バックリンク経由の遷移で「言及箇所へスクロール」するための保留情報と、遷移後スクロールの実施済みカード
  const pendingMentionRef = useRef<{ cardId: string; title: string; at: number } | null>(null);
  const scrollHandledRef = useRef<string | undefined>(undefined);

  // 外部から強制保存・クローズを呼び出せるようにする
  useImperativeHandle(ref, () => ({
    flushSave: () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      handleAutoSave();
    },
    triggerClose: () => {
      handleClose(); // Editor 内部の handleClose を経由させる
    }
  }));

  const [wikiSuggestions, setWikiSuggestions] = useState<string[]>([]);
  const [showWikiSuggestions, setShowWikiSuggestions] = useState(false);
  const [wikiSuggestionPos, setWikiSuggestionPos] = useState({ top: 0, left: 0 });
  const [wikiSuggestionIndex, setWikiSuggestionIndex] = useState(0);
  
  const [stackSuggestions, setStackSuggestions] = useState<string[]>([]);
  const [showStackSuggestions, setShowStackSuggestions] = useState(false);
  const [stackSuggestionIndex, setStackSuggestionIndex] = useState(0);

  // カード分割アシスト用：本文の選択範囲と分割フォーム
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number } | null>(null);
  const [showSplitForm, setShowSplitForm] = useState(false);
  const [splitTitle, setSplitTitle] = useState('');
  const [readSelection, setReadSelection] = useState('');
  const [splitHint, setSplitHint] = useState('');
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);

  // モバイル判定。分割ボタン等のモバイル用浮動要素は、キーボードの高さ計算ではなく
  // 「選択範囲の画面上の位置」に吸着させる（updateSplitBtnPos）。visualViewport の値は
  // PWA/WKWebView ではキーボードで変化しないことがあり、当てにならないため。
  const [isNarrow, setIsNarrow] = useState<boolean>(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches);
  const [splitBtnTop, setSplitBtnTop] = useState<number | null>(null);
  const updateSplitBtnPosRef = useRef<() => void>(() => {});
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setIsNarrow(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // 本文中のリンクを抽出
  const outgoingLinks = useMemo(() => {
    const linkMatches = body.match(/\[\[([^\]]+)\]\]/g) || [];
    return Array.from(new Set(
      linkMatches.map(match => match.slice(2, -2))
    ));
  }, [body]);

  // 2hopグループの展開状態と、折りたたみ上限（画面3行分）を決める列数の判定
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [isLgScreen, setIsLgScreen] = useState<boolean>(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsLgScreen(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // 関連タイル（Cosense形式）: 1hop（外向き・内向き・相互）と、2hop（中間カードごとのグループ）を算出する
  const relatedTiles = useMemo(() => {
    const selfTitle = initialCard?.title;
    const activeCards = allCards.filter(c => !c.isDeleted);
    const byTitle: Map<string, Card> = new Map(activeCards.map(c => [c.title, c] as [string, Card]));
    const linksOf = (card: Card) => {
      const m = card.body.match(/\[\[([^\]]+)\]\]/g) || [];
      return Array.from(new Set(m.map(x => x.slice(2, -2))));
    };

    const outTitles = outgoingLinks.filter(t => t !== selfTitle);
    const inCards = backlinks.filter(c => c.title !== selfTitle);
    const inTitles = new Set(inCards.map(c => c.title));
    const outSet = new Set(outTitles);

    type Tile = { card?: Card; title: string; direction: 'out' | 'in' | 'mutual' | null };
    const hop1: Tile[] = [];
    const hop1Titles = new Set<string>();

    // 外向き（本文の出現順。相互リンクはここに含めて⇄印を付ける。ファントムはcard無しで含める）
    for (const t of outTitles) {
      const card = byTitle.get(t);
      hop1.push({ card, title: t, direction: card && inTitles.has(t) ? 'mutual' : 'out' });
      hop1Titles.add(t);
    }
    // 内向きのみ
    for (const c of inCards) {
      if (outSet.has(c.title)) continue;
      hop1.push({ card: c, title: c.title, direction: 'in' });
      hop1Titles.add(c.title);
    }

    // 2hop: 中間カード（1hop）ごとにグループ化する（リンクグラフ上の距離2、双方向）。
    // 対象カードは最初に届いたグループにだけ出す（Cosense式の重複なし）
    const groups: { mid: Card; tiles: Card[] }[] = [];
    const assigned = new Set<string>();
    for (const mid of hop1.flatMap(t => (t.card ? [t.card] : []))) {
      const neighbors = new Set<string>(linksOf(mid));
      const esc = mid.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`\\[\\[${esc}\\]\\]`, 'i');
      for (const c of activeCards) {
        if (re.test(c.body)) neighbors.add(c.title);
      }
      const tiles: Card[] = [];
      for (const t of neighbors) {
        if (t === selfTitle || hop1Titles.has(t) || assigned.has(t)) continue;
        const card = byTitle.get(t);
        if (!card) continue;
        assigned.add(t);
        tiles.push(card);
      }
      if (tiles.length > 0) groups.push({ mid, tiles });
    }

    return { hop1, groups };
  }, [outgoingLinks, backlinks, allCards, initialCard?.title]);
  
  useEffect(() => {
    if (containerRef.current) {
        containerRef.current.scrollTop = 0;
    }
  }, [initialCard?.id]);

  // 読み取りモード時の左右スワイプでカード送り
  useEffect(() => {
    if (!onSwipeNavigate) return;

    const SWIPE_THRESHOLD = 80;   // 横方向の最小移動距離
    const DIRECTION_RATIO = 1.5;  // 横移動が縦移動の何倍以上ならスワイプとみなすか

    let touchStartX = 0;
    let touchStartY = 0;
    let isTracking = false;

    const container = containerRef.current;
    if (!container) return;

    const handleTouchStart = (e: TouchEvent) => {
      // 編集モード中、または候補ドロップダウン表示中は無効
      if (isEditingBody || showWikiSuggestions || showStackSuggestions) {
        isTracking = false;
        return;
      }
      // 横スクロール可能な要素（パンくずリスト等）の中から始まったタッチは、
      // その要素自身のスクロールに使うのでカード送りの対象にしない
      let el = e.target as HTMLElement | null;
      while (el && el !== container) {
        const style = window.getComputedStyle(el);
        if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && el.scrollWidth > el.clientWidth) {
          isTracking = false;
          return;
        }
        el = el.parentElement;
      }
      const touch = e.touches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      isTracking = true;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isTracking) return;
      // 編集モードに切り替わった場合などは中断
      if (isEditingBody || showWikiSuggestions || showStackSuggestions) {
        isTracking = false;
        return;
      }

      const touch = e.touches[0];
      const deltaX = touch.clientX - touchStartX;
      const deltaY = touch.clientY - touchStartY;

      if (Math.abs(deltaX) < SWIPE_THRESHOLD) return;
      if (Math.abs(deltaX) < Math.abs(deltaY) * DIRECTION_RATIO) return;

      if (deltaX < 0) {
        // 左スワイプ → 次のカード
        onSwipeNavigate('next');
      } else {
        // 右スワイプ → 前のカード
        onSwipeNavigate('prev');
      }
      isTracking = false;
    };

    const handleTouchEnd = () => {
      isTracking = false;
    };

    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: true });
    container.addEventListener('touchend', handleTouchEnd, { passive: true });

    return () => {
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
    };
  }, [onSwipeNavigate, isEditingBody, showWikiSuggestions, showStackSuggestions, initialCard?.id]);

  useEffect(() => {
      const isNewCard = !initialCard || !initialCard.id || initialCard.id.startsWith('new-');
      const isPhantom = !!initialCard?.title;

      if (isNewCard && !isPhantom && titleInputRef.current) {
          setTimeout(() => {
              titleInputRef.current?.focus();
          }, 50);
      }
  }, [initialCard]);

  useEffect(() => {
      if (titleInputRef.current) {
          titleInputRef.current.style.height = 'auto';
          titleInputRef.current.style.height = `${titleInputRef.current.scrollHeight}px`;
      }
  }, [title]);

  useEffect(() => {
      if (isEditingBody && bodyRef.current) {
          // スクロール位置を保存（containerRefの方）
          const scrollTop = containerRef.current?.scrollTop || 0;
          
          bodyRef.current.style.height = 'auto';
          bodyRef.current.style.height = `${bodyRef.current.scrollHeight}px`;
          
          // スクロール位置を復元（containerRefに対して）
          if (containerRef.current) {
              containerRef.current.scrollTop = scrollTop;
          }
      }
  }, [isEditingBody]);

  useEffect(() => {
      // 編集モードに入った瞬間だけフォーカスとカーソル位置を設定
      if (isEditingBody && bodyRef.current) {
          const isNewCard = !initialCard?.id || initialCard.id.startsWith('new-');
          const isPhantom = initialCard?.id?.startsWith('phantom-');
          
          // requestAnimationFrameを使って確実にDOMが更新された後に処理
          requestAnimationFrame(() => {
              if (!bodyRef.current) return;
              
              // 新規カードまたはphantomカードの場合はフォーカス
              if (isNewCard || isPhantom) {
                  bodyRef.current.focus();
              }
              
              // initialCursorOffsetが設定されている場合はカーソル位置を復元
              if (initialCursorOffset !== null) {
                  const len = bodyRef.current.value.length;
                  const pos = Math.min(Math.max(0, initialCursorOffset), len);
                  
                  // フォーカスしてからカーソル位置を設定
                  bodyRef.current.focus();
                  bodyRef.current.setSelectionRange(pos, pos);
                  setInitialCursorOffset(null);
              }
              
              // スクロール位置を復元
              if (savedScrollTop.current !== null && containerRef.current) {
                  containerRef.current.scrollTop = savedScrollTop.current;
                  savedScrollTop.current = null;
              }
          });
      }
  }, [isEditingBody, initialCursorOffset]);

  useEffect(() => {
      const currentId = initialCard?.id;
      const prevId = prevCardIdRef.current;

      if (initialCard) {
          // 自分の自動保存のエコー（内容がスナップショットと完全一致）なら取り込み直さない。
          // 状態もカーソルもエディタ側が最新の正なので、ここで復元すると古い caretRef の位置へ跳ぶ。
          const incoming = snapshotOfCard(initialCard);
          if (isSameSnapshot(appliedSnapshotRef.current, incoming)) {
              prevCardIdRef.current = currentId;
              return;
          }
          appliedSnapshotRef.current = incoming;

          // 復元に使うカーソル位置・選択範囲は caretRef（選択のたびに同期される直前の値）から取る。
          // ここで DOM から読み直すと、再レンダーで textarea の value が差し替わった際に
          // ブラウザが選択を末尾に倒した後の位置を拾ってしまう。
          const savedCaret = caretRef.current;
          
          setType(initialCard.type);
          setTitle(initialCard.title);
          setBody(initialCard.body);
          setDueDate(initialCard.dueDate ? new Date(initialCard.dueDate).toISOString().split('T')[0] : '');
          setCreatedAt(new Date(initialCard.createdAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16));
          setStacks(initialCard.stacks?.join(', ') || '');
          setCompleted(initialCard.completed || false);
          setIsPinned(initialCard.isPinned);
          setShowDeleteConfirm(false);
          setSelectionRange(null);
          selectionRangeRef.current = null;
          setShowSplitForm(false);
          setReadSelection('');
          setSplitHint('');
          
          // カーソル位置を復元（編集中のみ）
          if (savedCaret && isEditingBody && prevId === currentId) {
              setTimeout(() => {
                  if (bodyRef.current) {
                      bodyRef.current.setSelectionRange(savedCaret.start, savedCaret.end);
                  }
              }, 0);
          }
          
          if (!initialCard.id) {
              setIsEditingBody(true);
          } else if (prevId !== undefined && prevId !== currentId) {
              setIsEditingBody(false);
          }
      }
      
      prevCardIdRef.current = currentId;
  }, [initialCard?.id, initialCard]);

  // カード遷移後のスクロール位置を確定させる。本文stateが新しいカードに追いついた時点で実施。
  // 基本は先頭。バックリンク（内向き/相互タイル）経由なら、遷移先の本文にある言及箇所（[[自カード]]）へ。
  // iOSでは慣性スクロールの継続や表示位置の復元で1回の設定が上書きされることがあるため、
  // 短い間隔で数回設定し直す（ユーザーがスクロールを始めたら中断する）。
  useEffect(() => {
      const id = initialCard?.id;
      if (!id || scrollHandledRef.current === id) return;
      if (body !== initialCard.body || title !== initialCard.title) return;
      scrollHandledRef.current = id;

      const pending = pendingMentionRef.current;
      const mentionTitle = pending && pending.cardId === id && Date.now() - pending.at < 3000 ? pending.title : null;
      pendingMentionRef.current = null;

      const container = containerRef.current;
      if (!container) return;

      const applyScroll = () => {
          const c = containerRef.current;
          if (!c) return;
          if (mentionTitle && readViewRef.current) {
              const spans = readViewRef.current.querySelectorAll('span') as NodeListOf<HTMLElement>;
              const target = Array.from(spans).find(
                  el => el.textContent?.trim() === `[[${mentionTitle}]]`
              );
              if (target) {
                  const delta = target.getBoundingClientRect().top - c.getBoundingClientRect().top - 72;
                  c.scrollTop = Math.max(0, c.scrollTop + delta);
                  return;
              }
          }
          c.scrollTop = 0;
      };

      applyScroll();
      const raf = requestAnimationFrame(applyScroll);
      const timers = [window.setTimeout(applyScroll, 60), window.setTimeout(applyScroll, 180)];
      const cancel = () => {
          cancelAnimationFrame(raf);
          timers.forEach(t => window.clearTimeout(t));
      };
      container.addEventListener('touchstart', cancel, { once: true, passive: true });
      container.addEventListener('wheel', cancel, { once: true, passive: true });
      return () => {
          container.removeEventListener('touchstart', cancel);
          container.removeEventListener('wheel', cancel);
      };
  });

  useEffect(() => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);

      saveTimeoutRef.current = setTimeout(() => {
          handleAutoSave();
      }, 800);

      return () => {
          if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
      };
  }, [title, body, type, dueDate, stacks, createdAt, completed, isPinned]);

  const handleAutoSave = (bodyOverride?: string) => {
    const effectiveBody = bodyOverride ?? body;
    if (!title.trim() && !effectiveBody.trim()) return;
    
    const isNewCard = !initialCard?.id || 
                      initialCard.id.startsWith('new-') || 
                      initialCard.id.startsWith('phantom-');
    
    if (isNewCard) {
      return;
    }
    
    if (initialCard) {
        const stackList = stacks.split(',').map(s => s.trim()).filter(s => s.length > 0);
        const createdTimestamp = new Date(createdAt).getTime();
        let dueTimestamp: number | undefined = undefined;
        if (type === CardType.GTD && dueDate) {
            dueTimestamp = new Date(dueDate).getTime();
        }
        
        const normalizePin = (val: number | boolean | undefined) => {
            if (val === undefined || val === false) return false;
            return val;
        };
        
        const hasChanges = 
            initialCard.title !== title ||
            initialCard.body !== effectiveBody ||
            initialCard.type !== type ||
            initialCard.dueDate !== dueTimestamp ||
            (type === CardType.GTD && initialCard.completed !== completed) ||
            normalizePin(initialCard.isPinned) !== normalizePin(isPinned) ||
            JSON.stringify(initialCard.stacks?.sort()) !== JSON.stringify(stackList.sort());
        
        if (!hasChanges) {
            return;
        }
    }
    
    let dueTimestamp: number | undefined = undefined;
    if (type === CardType.GTD && dueDate) {
      dueTimestamp = new Date(dueDate).getTime();
    }
    const stackList = stacks.split(',').map(s => s.trim()).filter(s => s.length > 0);
    const createdTimestamp = new Date(createdAt).getTime();
    
    // 送った内容をスナップショットに記録し、保存の往復で戻ってきた initialCard を
    // エコーとして判別できるようにする（initialCard 取り込み effect 側で使用）。
    if (initialCard?.id) {
      appliedSnapshotRef.current = {
        id: initialCard.id,
        title,
        body: effectiveBody,
        type,
        dueDate: dueTimestamp,
        stacks: [...stackList].sort(),
        completed: type === CardType.GTD ? completed : false,
        isPinned,
        createdAt: createdTimestamp
      };
    }

    onSave({
      id: initialCard?.id,
      title,
      body: effectiveBody,
      type,
      dueDate: dueTimestamp,
      stacks: stackList,
      createdAt: createdTimestamp,
      completed: type === CardType.GTD ? completed : false,
      isPinned
    }, false);
  };

  const selectionRangeRef = useRef<{ start: number; end: number } | null>(null);
  // カーソル位置・選択範囲の最新値（折りたたまれたカーソルも含む）。保存の往復で initialCard が
  // 差し替わったときの復元に使う。
  const caretRef = useRef<{ start: number; end: number } | null>(null);
  // IME変換中は、変換文字列（下線表示）が textarea の選択範囲として見えるため、
  // 選択と誤認して分割ボタンを出さないよう、変換中は選択の同期を止める。
  const isComposingRef = useRef(false);
  // エディタが最後に props から取り込んだ内容／保存として送った内容のスナップショット。
  // initialCard がこれと一致する場合は自分の自動保存が往復して戻ってきただけ（エコー）なので、
  // 取り込み直しもカーソル復元もしない。IME変換中は caretRef が変換開始位置のまま古くなることがあり、
  // エコーのたびに復元するとカーソルが入力前の位置へ跳んでしまうため。
  type AppliedSnapshot = { id: string; title: string; body: string; type: CardType; dueDate?: number; stacks: string[]; completed: boolean; isPinned: boolean | number; createdAt: number };
  const appliedSnapshotRef = useRef<AppliedSnapshot | null>(null);
  const snapshotOfCard = (c: Card): AppliedSnapshot => ({
    id: c.id, title: c.title, body: c.body, type: c.type, dueDate: c.dueDate,
    stacks: [...(c.stacks || [])].sort(), completed: c.completed || false, isPinned: c.isPinned, createdAt: c.createdAt
  });
  const isSameSnapshot = (a: AppliedSnapshot | null, b: AppliedSnapshot) =>
    !!a && a.id === b.id && a.title === b.title && a.body === b.body && a.type === b.type &&
    a.dueDate === b.dueDate && a.completed === b.completed && a.isPinned === b.isPinned &&
    a.createdAt === b.createdAt && JSON.stringify(a.stacks) === JSON.stringify(b.stacks);
  // テキストエリアの選択範囲を state に同期する。
  // iOS Safari では textarea の select イベントがタッチ選択で安定して発火しないため、
  // 複数のイベントと selectionchange から拾う。値が変わったときだけ setState する。
  const syncSelectionRange = useCallback(() => {
    if (isComposingRef.current) return;
    const ta = bodyRef.current;
    if (!ta) return;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    if (s !== null && e !== null) caretRef.current = { start: s, end: e };
    const next = (s !== null && e !== null && s !== e) ? { start: s, end: e } : null;
    const prev = selectionRangeRef.current;
    if ((prev?.start ?? -1) !== (next?.start ?? -1) || (prev?.end ?? -1) !== (next?.end ?? -1)) {
      selectionRangeRef.current = next;
      setSelectionRange(next);
    }
    updateSplitBtnPosRef.current();
  }, []);

  // 編集モード中は selectionchange でも選択を拾う（iOSの選択ハンドルのドラッグ対策）。
  // 選択が畳まれたときはここでは消さない（右上のボタンをタップする前に選択が解除されても、
  // state 側の範囲が残っていればボタンが押せるようにするため）。
  useEffect(() => {
    if (!isEditingBody) return;
    const handler = () => {
      const ta = bodyRef.current;
      if (!ta || document.activeElement !== ta) return;
      if (ta.selectionStart !== ta.selectionEnd) syncSelectionRange();
    };
    document.addEventListener('selectionchange', handler);
    return () => document.removeEventListener('selectionchange', handler);
  }, [isEditingBody, syncSelectionRange]);

  // テキストエリア内のキャレット位置（画面座標）を、ミラー要素で実測する
  const getCaretClientRect = (ta: HTMLTextAreaElement, pos: number): { top: number; bottom: number } | null => {
    const style = window.getComputedStyle(ta);
    const div = document.createElement('div');
    const props = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'textIndent', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'] as const;
    props.forEach(p => { (div.style as any)[p] = (style as any)[p]; });
    div.style.position = 'absolute';
    div.style.top = '0';
    div.style.left = '0';
    div.style.visibility = 'hidden';
    div.style.whiteSpace = 'pre-wrap';
    div.style.wordWrap = 'break-word';
    div.style.overflowWrap = 'break-word';
    div.style.boxSizing = 'border-box';
    div.style.borderStyle = 'solid';
    div.style.borderColor = 'transparent';
    div.style.width = `${ta.offsetWidth}px`;
    div.textContent = ta.value.substring(0, pos);
    const marker = document.createElement('span');
    marker.textContent = ta.value.substring(pos, pos + 1) || '.';
    div.appendChild(marker);
    document.body.appendChild(div);
    const markerTop = marker.offsetTop;
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4;
    document.body.removeChild(div);
    const taRect = ta.getBoundingClientRect();
    const top = taRect.top + markerTop - ta.scrollTop;
    return { top, bottom: top + lineHeight };
  };

  // モバイル用浮動要素（分割ボタン・フォーム・ヒント）の縦位置を、選択範囲のすぐ下に合わせる。
  // 選択範囲は iOS が必ず画面内（キーボードの上）に見えるようスクロールするため、
  // ここに吸着させればキーボード裏に隠れない。画面下端を超える場合は選択の上に置く。
  const updateSplitBtnPos = useCallback(() => {
    if (!isNarrow) { setSplitBtnTop(null); return; }
    let below: number | null = null;
    let above: number | null = null;
    if (isEditingBody) {
      const ta = bodyRef.current;
      const range = selectionRangeRef.current;
      if (ta && range) {
        const endRect = getCaretClientRect(ta, range.end);
        if (endRect) below = endRect.bottom + 10;
        const startRect = getCaretClientRect(ta, range.start);
        if (startRect) above = startRect.top - 66;
      }
    } else {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const r = sel.getRangeAt(0).getBoundingClientRect();
        if (r.width > 0 || r.height > 0) { below = r.bottom + 10; above = r.top - 66; }
      }
    }
    if (below === null) { setSplitBtnTop(null); return; }
    const top = (below + 56 > window.innerHeight && above !== null && above > 0) ? above : below;
    setSplitBtnTop(Math.round(top));
  }, [isNarrow, isEditingBody]);

  useEffect(() => { updateSplitBtnPosRef.current = updateSplitBtnPos; }, [updateSplitBtnPos]);

  // スクロールやキーボード開閉で選択範囲の画面位置が動いたら、浮動要素を追従させる
  useEffect(() => {
    if (!isNarrow) return;
    const onMove = () => updateSplitBtnPos();
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', onMove);
    vv?.addEventListener('scroll', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      vv?.removeEventListener('resize', onMove);
      vv?.removeEventListener('scroll', onMove);
    };
  }, [isNarrow, updateSplitBtnPos]);

  const openSplitForm = (range: { start: number; end: number }) => {
    const selected = body.substring(range.start, range.end);
    if (!selected.trim()) return;
    const firstLine = selected.split('\n').map(l => l.trim()).find(l => l.length > 0) || '';
    setSplitTitle(firstLine.slice(0, 80));
    setShowSplitForm(true);
  };

  // 右上の分割ボタン：編集モードでは現在の選択範囲、プレビューでは選択テキストを本文中の範囲に対応付けてから開く
  const handleSplitButton = () => {
    if (showSplitForm) { setShowSplitForm(false); return; }
    if (isEditingBody) {
      if (selectionRange) openSplitForm(selectionRange);
      return;
    }
    const range = findBodyRange(body, readSelection);
    if (!range) {
      setSplitHint('プレビューの選択を本文中で特定できませんでした。編集画面で選択し直してください。');
      window.setTimeout(() => setSplitHint(''), 4000);
      return;
    }
    pendingSelectionRef.current = range;
    setSelectionRange(range);
    setIsEditingBody(true);
    openSplitForm(range);
  };

  const canSplit = isEditingBody ? !!selectionRange : readSelection.trim().length > 0;

  // プレビュー表示中は、読み取りビュー内のテキスト選択を追跡する
  useEffect(() => {
    if (isEditingBody) { setReadSelection(''); return; }
    const handler = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !readViewRef.current) { setReadSelection(''); updateSplitBtnPos(); return; }
      if (sel.anchorNode && readViewRef.current.contains(sel.anchorNode)) {
        setReadSelection(sel.toString());
      } else {
        setReadSelection('');
      }
      updateSplitBtnPos();
    };
    document.addEventListener('selectionchange', handler);
    return () => document.removeEventListener('selectionchange', handler);
  }, [isEditingBody, updateSplitBtnPos]);

  // プレビューから編集モードへ移った直後、対応付けた範囲をテキストエリアでも選択する
  useEffect(() => {
    if (isEditingBody && pendingSelectionRef.current) {
      const range = pendingSelectionRef.current;
      pendingSelectionRef.current = null;
      requestAnimationFrame(() => {
        if (bodyRef.current) {
          bodyRef.current.focus();
          bodyRef.current.setSelectionRange(range.start, range.end);
        }
      });
    }
  }, [isEditingBody]);

  const handleSplitConfirm = () => {
    if (!selectionRange) return;
    const titleToUse = splitTitle.trim();
    if (!titleToUse) return;
    const selectedText = body.substring(selectionRange.start, selectionRange.end);
    if (!selectedText.trim()) { setShowSplitForm(false); return; }
    const stackList = stacks.split(',').map(s => s.trim()).filter(s => s.length > 0);
    // 同名カードが既にある場合は新規作成せず、リンクへの置換だけを行う
    const alreadyExists = allCards.some(c => !c.isDeleted && c.title.toLowerCase() === titleToUse.toLowerCase());
    if (!alreadyExists && onCreateLinkedCard) {
      // 新規カードの本文は、選択範囲の2行目以降（1行目はタイトルになる）
      const selLines = selectedText.split('\n');
      const firstLineIdx = selLines.findIndex(l => l.trim().length > 0);
      const restBody = firstLineIdx >= 0 ? selLines.slice(firstLineIdx + 1).join('\n').replace(/^\n+/, '').replace(/\n+$/, '') : '';
      onCreateLinkedCard({ title: titleToUse, body: restBody, type, stacks: stackList });
    }
    const linkText = `[[${titleToUse}]]`;
    const linkStart = selectionRange.start;
    const newBody = body.substring(0, selectionRange.start) + linkText + body.substring(selectionRange.end);
    setBody(newBody);
    setShowSplitForm(false);
    setSelectionRange(null);
    selectionRangeRef.current = null;
    // 置換後の本文で元カードを即保存する（新規/ファントムの場合は内部でスキップされ、通常の保存フローに委ねる）
    handleAutoSave(newBody);
    requestAnimationFrame(() => {
      if (bodyRef.current) {
        const pos = linkStart + linkText.length;
        bodyRef.current.setSelectionRange(pos, pos);
      }
    });
  };

  const handleTogglePin = () => {
      const newState = isPinned ? false : Date.now();
      setIsPinned(newState);
  };

  useEffect(() => {
      if (isEditingBody && bodyRef.current) {
          bodyRef.current.style.height = 'auto';
          bodyRef.current.style.height = `${bodyRef.current.scrollHeight}px`;
      }
  }, [isEditingBody]);

  useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (!containerRef.current?.contains(document.activeElement)) {
            return;
        }

        // Ctrl+左右でインデント調整
        if ((e.ctrlKey || e.metaKey) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && bodyRef.current && document.activeElement === bodyRef.current) {
          e.preventDefault();
          
          const textarea = bodyRef.current;
          const cursorPos = textarea.selectionStart;
          const text = textarea.value;
          
          // 現在の行の開始位置を計算
          const beforeCursor = text.substring(0, cursorPos);
          const currentLineStart = beforeCursor.lastIndexOf('\n') + 1;
          
          if (e.key === 'ArrowRight') {
            // インデント追加（2スペース）
            const newText = text.substring(0, currentLineStart) + '  ' + text.substring(currentLineStart);
            const newPos = cursorPos + 2;
            
            setBody(newText);
            
            requestAnimationFrame(() => {
              if (bodyRef.current) {
                bodyRef.current.setSelectionRange(newPos, newPos);
              }
            });
            
          } else if (e.key === 'ArrowLeft') {
            const currentLineEnd = text.indexOf('\n', currentLineStart);
            const lineEnd = currentLineEnd === -1 ? text.length : currentLineEnd;
            const currentLine = text.substring(currentLineStart, lineEnd);
            
            let removedChars = 0;
            let newText = text;
            
            if (currentLine.startsWith('  ')) {
              newText = text.substring(0, currentLineStart) + text.substring(currentLineStart + 2);
              removedChars = 2;
            } else if (currentLine.startsWith(' ')) {
              newText = text.substring(0, currentLineStart) + text.substring(currentLineStart + 1);
              removedChars = 1;
            }
            
            if (removedChars > 0) {
              const newPos = Math.max(cursorPos - removedChars, currentLineStart);
              
              setBody(newText);
              
              requestAnimationFrame(() => {
                if (bodyRef.current) {
                  bodyRef.current.setSelectionRange(newPos, newPos);
                }
              });
            }
          }
          return;
        }

        // Ctrl+上下で行入れ替え
        if ((e.ctrlKey || e.metaKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && bodyRef.current && document.activeElement === bodyRef.current) {
          e.preventDefault();
          
          const textarea = bodyRef.current;
          const text = textarea.value;
          const cursorPos = textarea.selectionStart;
          
          // 現在の行を特定
          const lines = text.split('\n');
          let currentLineIndex = 0;
          let charCount = 0;
          
          for (let i = 0; i < lines.length; i++) {
            charCount += lines[i].length + 1;
            if (charCount > cursorPos) {
              currentLineIndex = i;
              break;
            }
          }
          
          if (e.key === 'ArrowUp' && currentLineIndex > 0) {
            // 上の行と入れ替え
            const temp = lines[currentLineIndex];
            lines[currentLineIndex] = lines[currentLineIndex - 1];
            lines[currentLineIndex - 1] = temp;
            
            const newText = lines.join('\n');
            const newPos = cursorPos - lines[currentLineIndex].length - 1;
            
            setBody(newText);
            
            requestAnimationFrame(() => {
              if (bodyRef.current) {
                bodyRef.current.setSelectionRange(newPos, newPos);
              }
            });
            
          } else if (e.key === 'ArrowDown' && currentLineIndex < lines.length - 1) {
            // 下の行と入れ替え
            const temp = lines[currentLineIndex];
            lines[currentLineIndex] = lines[currentLineIndex + 1];
            lines[currentLineIndex + 1] = temp;
            
            const newText = lines.join('\n');
            const newPos = cursorPos + lines[currentLineIndex].length + 1;
            
            setBody(newText);
            
            requestAnimationFrame(() => {
              if (bodyRef.current) {
                bodyRef.current.setSelectionRange(newPos, newPos);
              }
            });
          }
          
          return;
        }

        // Ctrl+Enterで保存して閉じる
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          
          if (!title.trim() && !body.trim()) {
              onCancel();
              return;
          }
          
          handleAutoSave();
          onSave({
              id: initialCard?.id,
              title,
              body,
              type,
              dueDate: type === CardType.GTD && dueDate ? new Date(dueDate).getTime() : undefined,
              stacks: stacks.split(',').map(s => s.trim()).filter(s => s.length > 0),
              createdAt: new Date(createdAt).getTime(),
              completed: type === CardType.GTD ? completed : false,
              isPinned
          }, true);
          return;
        }

        // Alt+Tでタイムスタンプ挿入
        if (e.altKey && e.key.toLowerCase() === 't') {
          e.preventDefault();
          if (!isEditingBody) {
              setInitialCursorOffset(body.length);
              setIsEditingBody(true);
              setTimeout(() => insertTimestamp(), 50);
          } else {
              insertTimestamp();
          }
        }

        // Wiki補完
        if (showWikiSuggestions) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setWikiSuggestionIndex(prev => (prev + 1) % wikiSuggestions.length); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setWikiSuggestionIndex(prev => (prev - 1 + wikiSuggestions.length) % wikiSuggestions.length); }
            else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); selectWikiSuggestion(wikiSuggestions[wikiSuggestionIndex]); }
            else if (e.key === 'Escape') { setShowWikiSuggestions(false); e.stopPropagation(); }
            return;
        }

        // Tag補完
        if (showStackSuggestions) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setStackSuggestionIndex(prev => (prev + 1) % stackSuggestions.length); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setStackSuggestionIndex(prev => (prev - 1 + stackSuggestions.length) % stackSuggestions.length); }
            else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); selectStackSuggestion(stackSuggestions[stackSuggestionIndex]); }
            else if (e.key === 'Escape') { setShowStackSuggestions(false); e.stopPropagation(); }
            return;
        }

        // Escapeで閉じる
        if (e.key === 'Escape' && !showDeleteConfirm) {
          handleClose();
        } else if (e.key === 'Escape' && showDeleteConfirm) {
            setShowDeleteConfirm(false);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
  }, [body, onCancel, showWikiSuggestions, showStackSuggestions, wikiSuggestions, wikiSuggestionIndex, stackSuggestions, stackSuggestionIndex, isEditingBody, showDeleteConfirm, title, type, dueDate, stacks, createdAt, completed, isPinned, initialCard?.id, onSave]);

  const insertTimestamp = () => {
    if (!bodyRef.current) return;
    const now = new Date();
    const timestampStr = ` ${formatTimestampByPattern(now, dateFormat)} `;
    const start = bodyRef.current.selectionStart;
    const end = bodyRef.current.selectionEnd;
    const newBody = body.substring(0, start) + timestampStr + body.substring(end);
    setBody(newBody);
    setTimeout(() => {
        if(bodyRef.current) {
            bodyRef.current.selectionStart = bodyRef.current.selectionEnd = start + timestampStr.length;
            bodyRef.current.focus();
        }
    }, 0);
  };

  const getCaretCoordinates = (element: HTMLTextAreaElement, position: number) => {
    const div = document.createElement('div');
    const style = getComputedStyle(element);
    Array.from(style).forEach((prop) => { div.style.setProperty(prop, style.getPropertyValue(prop)); });
    div.style.position = 'absolute';
    div.style.visibility = 'hidden';
    div.style.whiteSpace = 'pre-wrap';
    div.style.width = `${element.clientWidth}px`;
    div.textContent = element.value.substring(0, position);
    const span = document.createElement('span');
    span.textContent = element.value.substring(position) || '.';
    div.appendChild(span);
    document.body.appendChild(div);
    const { offsetLeft: spanLeft, offsetTop: spanTop } = span;
    document.body.removeChild(div);
    return { top: spanTop - element.scrollTop, left: spanLeft - element.scrollLeft };
  };

  // プログラム側で本文を差し替えたとき（リストの自動継続など）の後処理。
  // 通常入力と違い onChange が発火しないため高さの再計算が走らず、増えた行が
  // overflow-hidden で見切れてしまう。手動で再計算し、キャレット行がコンテナの
  // 表示範囲外にあれば見える位置までスクロールする。
  const syncBodyAfterProgrammaticEdit = (caretPos: number) => {
    requestAnimationFrame(() => {
      const ta = bodyRef.current;
      if (!ta) return;
      const container = containerRef.current;
      const scrollTop = container?.scrollTop || 0;
      ta.style.height = 'auto';
      ta.style.height = `${ta.scrollHeight}px`;
      if (container) container.scrollTop = scrollTop;
      ta.setSelectionRange(caretPos, caretPos);
      if (container) {
        const caretRect = getCaretClientRect(ta, caretPos);
        if (caretRect) {
          const containerRect = container.getBoundingClientRect();
          if (caretRect.bottom > containerRect.bottom) {
            container.scrollTop += caretRect.bottom - containerRect.bottom + 8;
          } else if (caretRect.top < containerRect.top) {
            container.scrollTop -= containerRect.top - caretRect.top + 8;
          }
        }
      }
    });
  };

  const handleBodyChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const val = e.target.value;
      setBody(val);

      if (bodyRef.current) {
          const scrollTop = containerRef.current?.scrollTop || 0;
          bodyRef.current.style.height = 'auto';
          bodyRef.current.style.height = `${bodyRef.current.scrollHeight}px`;
          if (containerRef.current) {
              containerRef.current.scrollTop = scrollTop;
          }
      }
      
      const cursor = e.target.selectionStart;
      const textBeforeCursor = val.substring(0, cursor);
      const match = textBeforeCursor.match(/\[\[([^\]]*)$/);
      if (match) {
          const term = match[1];
          const matches = allTitles.filter(t => t.toLowerCase().includes(term.toLowerCase()) && t !== title).slice(0, 5);
          if (matches.length > 0) {
            setWikiSuggestions(matches);
            setShowWikiSuggestions(true);
            setWikiSuggestionIndex(0);
            const coords = getCaretCoordinates(e.target, cursor);
            setWikiSuggestionPos({ top: coords.top + 24, left: coords.left });
          } else {
            setShowWikiSuggestions(false);
          }
      } else {
          setShowWikiSuggestions(false);
      }
  };

  const selectWikiSuggestion = (suggestion: string) => {
      if (!bodyRef.current) return;
      const cursor = bodyRef.current.selectionStart;
      const textBeforeCursor = body.substring(0, cursor);
      const textAfterCursor = body.substring(cursor);
      const lastOpenBracket = textBeforeCursor.lastIndexOf('[[');
      if (lastOpenBracket !== -1) {
          const newBody = body.substring(0, lastOpenBracket) + `[[${suggestion}]]` + textAfterCursor;
          setBody(newBody);
          setShowWikiSuggestions(false);
          setTimeout(() => {
             if (bodyRef.current) {
                 const newCursor = lastOpenBracket + suggestion.length + 4;
                 bodyRef.current.focus();
                 bodyRef.current.setSelectionRange(newCursor, newCursor);
             }
          }, 0);
      }
  };

  const handleStackChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const val = e.target.value;
      setStacks(val);
      const parts = val.split(/,|、/);
      const currentInput = parts[parts.length - 1].trim();
      if (currentInput.length > 0) {
          const matches = availableStacks.filter(s => s.toLowerCase().includes(currentInput.toLowerCase()) && !parts.slice(0, -1).map(p => p.trim()).includes(s)).slice(0, 5);
          if (matches.length > 0) {
              setStackSuggestions(matches);
              setShowStackSuggestions(true);
              setStackSuggestionIndex(0);
          } else {
              setShowStackSuggestions(false);
          }
      } else {
          setShowStackSuggestions(false);
      }
  };

  const handleStackKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Tab' && !e.shiftKey) {
          e.preventDefault();
          
          // 編集モードに切り替えてフォーカス
          setIsEditingBody(true);
          
          // 次のフレームでフォーカスとカーソル位置を設定
          requestAnimationFrame(() => {
              if (bodyRef.current) {
                  bodyRef.current.focus();
                  // カーソルを本文の最後に配置
                  const len = bodyRef.current.value.length;
                  bodyRef.current.setSelectionRange(len, len);
              }
          });
      }
  };

  const selectStackSuggestion = (suggestion: string) => {
      const parts = stacks.split(',');
      parts.pop();
      parts.push(' ' + suggestion);
      setStacks(parts.join(',') + ', ');
      setShowStackSuggestions(false);
      stackInputRef.current?.focus();
  };

  const handleViewModeClick = (e: React.MouseEvent<HTMLDivElement>) => {
      // テキスト選択中はクリック位置の検出をスキップ
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) {
          return;
      }

      // クリック位置を基にカーソル位置を計算
      let offset = 0;
      
      if (readViewRef.current) {
          // クリック位置に最も近いテキストノードとオフセットを取得
          const range = document.caretRangeFromPoint(e.clientX, e.clientY);
          
          if (range && readViewRef.current.contains(range.startContainer)) {
              // readViewRefの先頭からクリック位置までのテキスト長を計算
              const preRange = document.createRange();
              preRange.selectNodeContents(readViewRef.current);
              preRange.setEnd(range.startContainer, range.startOffset);
              offset = preRange.toString().length;
          } else {
              // フォールバック: クリック位置が取得できない場合は末尾
              offset = body.length;
          }
      }
      
      // スクロール位置を保存
      if (containerRef.current) {
          savedScrollTop.current = containerRef.current.scrollTop;
      }
      
      setInitialCursorOffset(offset);
      setIsEditingBody(true);
  };

  const handleDeleteClick = () => {
      setShowDeleteConfirm(true);
  };

  const confirmDelete = () => {
      if (initialCard?.id && onDelete) {
          onDelete(initialCard.id);
      }
  };

  const handleClose = () => {
    const isNewCard = !initialCard?.id || initialCard.id.startsWith('new-');
    const isPhantom = initialCard?.id?.startsWith('phantom-');
    
    if (isPhantom) {
        // phantom カードの場合は本文がある場合のみ保存
        if (body.trim()) {
        let dueTimestamp: number | undefined = undefined;
        if (type === CardType.GTD && dueDate) {
            dueTimestamp = new Date(dueDate).getTime();
        }
        const stackList = stacks.split(',').map(s => s.trim()).filter(s => s.length > 0);
        const createdTimestamp = new Date(createdAt).getTime();
        
        onSave({
            id: initialCard?.id,
            title: title.trim() || '無題',
            body,
            type,
            dueDate: dueTimestamp,
            stacks: stackList,
            createdAt: createdTimestamp,
            completed: type === CardType.GTD ? completed : false,
            isPinned
        }, true);
        } else {
        // 本文がない場合は保存せずに閉じる
        onCancel();
        }
    } else if (isNewCard) {
        // 新規カードの場合はタイトルまたは本文があれば保存
        if (title.trim() || body.trim()) {
        let dueTimestamp: number | undefined = undefined;
        if (type === CardType.GTD && dueDate) {
            dueTimestamp = new Date(dueDate).getTime();
        }
        const stackList = stacks.split(',').map(s => s.trim()).filter(s => s.length > 0);
        const createdTimestamp = new Date(createdAt).getTime();
        
        onSave({
            id: initialCard?.id,
            title: title.trim() || '無題',
            body,
            type,
            dueDate: dueTimestamp,
            stacks: stackList,
            createdAt: createdTimestamp,
            completed: type === CardType.GTD ? completed : false,
            isPinned
        }, true);
        } else {
        onCancel();
        }
    } else {
        // 既存カードの編集完了（自動保存済み）
        onCancel();
    }
  };

  const TYPE_COLORS_BG = {
    [CardType.Record]: 'bg-blue-100 text-blue-800',
    [CardType.Discovery]: 'bg-red-100 text-red-800',
    [CardType.GTD]: 'bg-green-100 text-green-800',
    [CardType.Reference]: 'bg-yellow-100 text-yellow-800',
  };

  const TYPE_BORDER_COLOR = {
    [CardType.Record]: 'border-t-blue-500',
    [CardType.Discovery]: 'border-t-red-500',
    [CardType.GTD]: 'border-t-green-500',
    [CardType.Reference]: 'border-t-yellow-500',
  };

  // 分割フォーム・ヒント・モバイル用フローティングボタン。
  // モバイルではカード内の absolute 配置だとキーボードやスクロールで見えなくなるため、
  // body 直下へのポータルで「見えている領域の下端（＝キーボードの上）」に固定表示する。
  const splitFormAppearance = "bg-white border border-stone-200 shadow-xl rounded-md p-2 animate-in zoom-in-95 duration-150";
  const splitFormInner = (
    <>
      <div className="flex items-center gap-2">
          <Scissors size={14} className="text-stone-500 shrink-0" />
          <input
              autoFocus
              value={splitTitle}
              onChange={(e) => setSplitTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSplitConfirm(); if (e.key === 'Escape') setShowSplitForm(false); }}
              placeholder="新しいカードのタイトル"
              className="flex-1 min-w-0 bg-white border border-stone-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
      </div>
      <p className="text-[11px] text-stone-400 mt-1.5">選択範囲の1行目がタイトル、2行目以降が本文の新しいカードになり、元の場所はリンクに置き換わります</p>
      <div className="flex justify-end gap-2 mt-2">
          <button onClick={() => setShowSplitForm(false)} className="text-xs bg-stone-200 text-stone-600 px-3 py-1.5 rounded hover:bg-stone-300 transition-colors">キャンセル</button>
          <button onClick={handleSplitConfirm} className="text-xs bg-stone-800 text-white px-3 py-1.5 rounded hover:bg-stone-900 transition-colors">分割</button>
      </div>
    </>
  );
  const splitFormEl = !showSplitForm ? null : isNarrow
    ? createPortal(<div className={splitFormAppearance} style={{ position: 'fixed', left: 8, right: 8, top: splitBtnTop ?? 120, zIndex: 60 } as React.CSSProperties}>{splitFormInner}</div>, document.body)
    : <div className={`absolute top-12 right-2 z-20 w-[min(22rem,calc(100vw-2rem))] ${splitFormAppearance}`}>{splitFormInner}</div>;
  const splitHintAppearance = "bg-white border border-amber-200 shadow-xl rounded-md px-3 py-2 text-xs text-stone-600 animate-in zoom-in-95 duration-150";
  const splitHintEl = (!splitHint || showSplitForm) ? null : isNarrow
    ? createPortal(<div className={splitHintAppearance} style={{ position: 'fixed', left: 8, right: 8, top: splitBtnTop ?? 120, zIndex: 60 } as React.CSSProperties}>{splitHint}</div>, document.body)
    : <div className={`absolute top-12 right-2 z-20 w-[min(22rem,calc(100vw-2rem))] ${splitHintAppearance}`}>{splitHint}</div>;
  const mobileSplitButtonEl = (isNarrow && canSplit && !showSplitForm && splitBtnTop !== null)
    ? createPortal(
        <button onClick={handleSplitButton} className="bg-stone-800 text-white p-3.5 rounded-full shadow-2xl flex items-center justify-center active:scale-95 transition-transform" style={{ position: 'fixed', right: 16, top: splitBtnTop, zIndex: 60 } as React.CSSProperties} title="選択範囲を別カードにする">
          <Scissors size={22} />
        </button>, document.body)
    : null;

  return (
    <div className={`bg-paper w-full max-w-full h-auto max-h-full flex flex-col shadow-none overflow-hidden relative border-t-[8px] ${TYPE_BORDER_COLOR[type]}`}>
      
      {/* Delete Confirmation Overlay */}
      {showDeleteConfirm && (
          <div className="absolute inset-0 bg-stone-900/10 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
              <div className="bg-white p-6 rounded-lg shadow-xl max-w-sm w-full border border-stone-200 animate-in zoom-in-95 duration-200">
                  <div className="flex flex-col items-center text-center gap-3 mb-6">
                      <div className="bg-red-100 p-3 rounded-full text-red-600">
                          <AlertTriangle size={32} />
                      </div>
                      <h3 className="text-lg font-bold text-stone-800">カードを削除しますか？</h3>
                  </div>
                  <div className="flex gap-3">
                      <button onClick={() => setShowDeleteConfirm(false)} className="flex-1 px-4 py-2 rounded-md bg-stone-100 text-stone-600 hover:bg-stone-200 font-medium transition-colors">キャンセル</button>
                      <button onClick={confirmDelete} className="flex-1 px-4 py-2 rounded-md bg-red-600 text-white hover:bg-red-700 font-bold transition-colors shadow-sm">削除する</button>
                  </div>
              </div>
          </div>
      )}

      {/* Top Header Buttons */}
      <div className="absolute top-2 right-2 z-10 flex items-center gap-2">
           {onMoveToSide && initialCard?.id && (
             <button
                onClick={onMoveToSide}
                className="hidden md:block text-stone-300 hover:text-stone-500 p-2 rounded-full hover:bg-stone-100 transition-colors"
                title="右側に移動して一覧に戻る"
             >
                <ArrowRightFromLine size={20} />
             </button>
           )}
           {(canSplit || showSplitForm) && (
           <button
              onClick={handleSplitButton}
              className="hidden sm:block p-2 rounded-full transition-colors text-stone-400 hover:text-stone-700 hover:bg-stone-100"
              title="選択範囲を別カードにする"
           >
              <Scissors size={20} />
           </button>
           )}
           {initialCard?.id && (
             <button
                onClick={handleDeleteClick}
                className="text-stone-300 hover:text-red-500 p-2 rounded-full hover:bg-red-50 transition-colors"
                title="削除"
             >
                <Trash2 size={20} />
             </button>
           )}
           <button
              onClick={handleTogglePin}
              className={`p-2 rounded-full transition-colors ${isPinned ? 'text-yellow-500' : 'text-stone-300 hover:text-stone-500'}`}
              title={isPinned ? "ピン留めを解除" : "ピン留め"}
           >
              <Pin size={20} fill={isPinned ? "currentColor" : "none"} />
           </button>
          <button onClick={handleClose} className="text-stone-400 hover:text-stone-600 p-2 rounded-full hover:bg-stone-100 transition-colors">
              <X size={24} />
          </button>
      </div>

      {/* 分割フォーム・ヒント・モバイル用ボタン（定義は return 直前。モバイルでは body 直下にポータル表示） */}
      {splitFormEl}
      {splitHintEl}
      {mobileSplitButtonEl}

      <div ref={containerRef} className="modal-scroll-area flex-1 overflow-y-auto min-h-0 p-4 sm:p-6 pb-20">
        {/* パンくず（移動履歴）：リンクで辿ってきたカード列。クリックでそのカードまで戻る */}
        {navTrail.length > 0 && onTrailJump && (
          <div className="flex items-center gap-1 mb-3 pr-24 overflow-x-auto whitespace-nowrap text-xs text-stone-400">
            <button
              onClick={() => onTrailJump(navTrail[navTrail.length - 1].id)}
              className="flex items-center gap-0.5 shrink-0 px-1.5 py-1 rounded bg-stone-100 hover:bg-stone-200 text-stone-500 hover:text-stone-700 transition-colors"
            >
              <ArrowLeft size={12} /> 戻る
            </button>
            {navTrail.map((crumb) => (
              <span key={crumb.id} className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => onTrailJump(crumb.id)}
                  className="max-w-[9rem] truncate hover:text-blue-600 hover:underline transition-colors"
                  title={crumb.title}
                >
                  {crumb.title}
                </button>
                <ChevronRight size={12} className="text-stone-300 shrink-0" />
              </span>
            ))}
            <span className="max-w-[9rem] truncate text-stone-700 font-medium" title={title}>
              {title || 'タイトルなし'}
            </span>
          </div>
        )}

        {/* Type & Date Header */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 mb-4">
            <div className="flex gap-2">
                {(Object.values(CardType) as CardType[]).map((t) => (
                <button
                    key={t}
                    onClick={() => setType(t)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wide flex items-center gap-2 ${
                    type === t
                        ? TYPE_COLORS_BG[t] + ' shadow-sm transform scale-105'
                        : 'bg-stone-100 text-stone-400 hover:bg-stone-200'
                    }`}
                    title={t}
                >
                    <TypeIcon type={t} />
                </button>
                ))}
            </div>

            <div className="flex items-center gap-2 text-stone-400 text-sm ml-auto sm:ml-0">
                <Clock size={14} />
                <input
                    type="datetime-local"
                    value={createdAt}
                    onChange={(e) => setCreatedAt(e.target.value)}
                    className="bg-transparent border-none focus:ring-0 text-stone-500 text-xs font-mono p-0"
                />
            </div>
        </div>

        {/* Title & Complete Toggle */}
        <div className="flex items-start gap-4 mb-4 min-w-0">
            <textarea
                ref={titleInputRef}
                placeholder="タイトルなし"
                className={`flex-1 min-w-0 max-w-full text-xl sm:text-2xl font-bold font-sans text-ink placeholder-stone-300 border-none focus:outline-none bg-transparent p-0 resize-none overflow-hidden ${completed ? 'text-stone-400' : ''}`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                }}
                rows={1}
                autoFocus={!initialCard?.id && !initialCard?.title}
            />
            {(() => {
                const titleLink = parseTitleAsLink(title);
                if (titleLink) {
                    return (
                        <a
                            href={titleLink.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 text-stone-300 hover:text-blue-600 transition-colors p-1"
                            title={titleLink.url}
                        >
                            <ExternalLink size={28} />
                        </a>
                    );
                }
                if (type === CardType.GTD) {
                    return (
                        <button
                            onClick={() => setCompleted(!completed)}
                            title={completed ? "完了を解除" : "完了にする"}
                            className={`shrink-0 transition-colors transform active:scale-95 ${completed ? 'text-green-600' : 'text-stone-300 hover:text-green-500'}`}
                        >
                            {completed ? <CheckCircle size={32} /> : <Circle size={32} />}
                        </button>
                    );
                }
                return null;
            })()}
        </div>

        {/* Metadata Inputs */}
        <div className="flex flex-wrap gap-4 mb-4 relative">
            {type === CardType.GTD && (
                <div className="flex items-center gap-2 text-stone-600 text-sm bg-stone-100/50 px-3 py-1.5 rounded border border-stone-200">
                    <span className="text-xs font-bold uppercase">Due:</span>
                    <input
                        type="date"
                        className="bg-transparent focus:outline-none"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                    />
                </div>
            )}
            <div className="flex-1 min-w-[200px] relative">
                <input
                    ref={stackInputRef}
                    type="text"
                    placeholder="タグ (カンマ区切り)"
                    className="w-full bg-transparent border-b border-stone-200 px-0 py-1.5 text-sm focus:outline-none focus:border-stone-400 transition-all text-stone-600 placeholder-stone-300"
                    value={stacks}
                    onChange={handleStackChange}
                    onKeyDown={handleStackKeyDown}
                    onBlur={() => setTimeout(() => setShowStackSuggestions(false), 200)}
                />
                {/* Stack Autocomplete Dropdown */}
                {showStackSuggestions && (
                    <div className="absolute top-full left-0 w-full bg-white border border-stone-200 shadow-lg rounded-md z-20 mt-1 max-h-40 overflow-y-auto">
                        {stackSuggestions.map((suggestion, idx) => (
                            <div
                                key={suggestion}
                                className={`px-3 py-2 text-sm cursor-pointer hover:bg-stone-100 ${idx === stackSuggestionIndex ? 'bg-stone-100 font-medium' : ''}`}
                                onClick={() => selectStackSuggestion(suggestion)}
                                onMouseEnter={() => setStackSuggestionIndex(idx)}
                            >
                                {suggestion}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>

        {/* Body Editor with Click-to-Edit */}
        <div className="relative min-h-[150px]">
            {isEditingBody ? (
                <>
                    <textarea
                        ref={bodyRef}
                        onSelect={syncSelectionRange}
                        onKeyUp={syncSelectionRange}
                        onMouseUp={syncSelectionRange}
                        onTouchEnd={syncSelectionRange}
                        onClick={syncSelectionRange}
                        onInput={syncSelectionRange}
                        onCompositionStart={() => {
                            isComposingRef.current = true;
                            selectionRangeRef.current = null;
                            setSelectionRange(null);
                            setSplitBtnTop(null);
                        }}
                        onCompositionEnd={() => {
                            isComposingRef.current = false;
                            syncSelectionRange();
                        }}
                        className="block w-full min-h-[150px] resize-none border-none focus:outline-none bg-transparent text-[17px] font-sans leading-relaxed text-ink/90 placeholder-stone-300 overflow-hidden"
                        placeholder="内容を入力... (Alt+T: タイムスタンプ, [[ : リンク)"
                        value={body}
                        onChange={handleBodyChange}
                        onKeyDown={(e) => {
                            // ショートカット（選択中のみ）：Ctrl/Cmd+L = 選択範囲を [[ ]] で囲う、Ctrl/Cmd+K = 選択範囲を別カードに切り出す
                            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
                                const shortcutKey = e.key.toLowerCase();
                                if (shortcutKey === 'l' || shortcutKey === 'k') {
                                    const ta = e.target as HTMLTextAreaElement;
                                    const s = ta.selectionStart;
                                    const en = ta.selectionEnd;
                                    if (s !== null && en !== null && s !== en) {
                                        e.preventDefault();
                                        if (shortcutKey === 'k') {
                                            const range = { start: s, end: en };
                                            selectionRangeRef.current = range;
                                            setSelectionRange(range);
                                            openSplitForm(range);
                                        } else {
                                            const selectedText = ta.value.substring(s, en);
                                            if (!(selectedText.startsWith('[[') && selectedText.endsWith(']]'))) {
                                                const newBody = ta.value.substring(0, s) + '[[' + selectedText + ']]' + ta.value.substring(en);
                                                // 保存の往復で選択が末尾に飛ばないよう、復元先を先に記録しておく
                                                caretRef.current = { start: s + 2, end: en + 2 };
                                                selectionRangeRef.current = { start: s + 2, end: en + 2 };
                                                setSelectionRange({ start: s + 2, end: en + 2 });
                                                setBody(newBody);
                                                handleAutoSave(newBody);
                                                requestAnimationFrame(() => {
                                                    if (bodyRef.current) bodyRef.current.setSelectionRange(s + 2, en + 2);
                                                });
                                            }
                                        }
                                        return;
                                    }
                                }
                            }
                            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                                const textarea = e.target as HTMLTextAreaElement;
                                const text = textarea.value;
                                const cursorPos = textarea.selectionStart;
                                
                                // 現在の行を取得
                                const beforeCursor = text.substring(0, cursorPos);
                                const currentLineStart = beforeCursor.lastIndexOf('\n') + 1;
                                const currentLine = text.substring(currentLineStart, cursorPos);
                                
                                // リストマーカーのパターンを検出（インデント含む）
                                const listMatch = currentLine.match(/^(\s*)([-*+])\s/);
                                
                                if (listMatch) {
                                    e.preventDefault();
                                    
                                    const [fullMatch, indent, marker] = listMatch;
                                    
                                    // 現在の行がマーカーだけの空行なら、マーカーを削除して普通の改行
                                    if (currentLine.trim() === marker) {
                                        const newText = text.substring(0, currentLineStart) + text.substring(cursorPos);
                                        setBody(newText);
                                        syncBodyAfterProgrammaticEdit(currentLineStart);
                                        return;
                                    }
                                    
                                    // 改行 + 同じインデント + 同じマーカーを挿入
                                    const insertText = `\n${indent}${marker} `;
                                    const newText = text.substring(0, cursorPos) + insertText + text.substring(cursorPos);
                                    const newCursorPos = cursorPos + insertText.length;
                                    
                                    setBody(newText);
                                    syncBodyAfterProgrammaticEdit(newCursorPos);
                                }
                            }
                        }}
                        onBlur={() => {
                            setTimeout(() => {
                                if (!showWikiSuggestions) {
                                    setIsEditingBody(false);
                                }
                            }, 200);
                        }}
                    />
                    
                     {/* WikiLink Autocomplete Dropdown */}
                    {showWikiSuggestions && (
                        <div
                            className="absolute bg-white border border-stone-200 shadow-xl rounded-md z-30 max-h-60 overflow-y-auto min-w-[200px]"
                            style={{ top: wikiSuggestionPos.top, left: wikiSuggestionPos.left }}
                        >
                            {wikiSuggestions.map((suggestion, idx) => (
                                <div
                                    key={suggestion}
                                    className={`px-3 py-2 text-sm cursor-pointer hover:bg-blue-50 ${idx === wikiSuggestionIndex ? 'bg-blue-50 text-blue-800' : 'text-stone-700'}`}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        selectWikiSuggestion(suggestion);
                                    }}
                                    onMouseEnter={() => setWikiSuggestionIndex(idx)}
                                >
                                    <span className="font-bold text-blue-300 mr-1">[[</span>
                                    {suggestion}
                                    <span className="font-bold text-blue-300 ml-1">]]</span>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            ) : (
                <div
                    ref={readViewRef}
                    onClick={handleViewModeClick}
                    onClickCapture={(e) => {
                        // テキスト選択中は、リンク等のクリック（カード移動）を発火させない
                        const sel = window.getSelection();
                        if (sel && !sel.isCollapsed && sel.toString().length > 0) {
                            e.stopPropagation();
                            e.preventDefault();
                        }
                    }}
                    tabIndex={0}
                    className="w-full min-h-[150px] cursor-text outline-none"
                >
                    <CardRenderer
                        content={body || '内容なし'}
                        onLinkClick={onNavigate}
                        className={!body ? 'text-stone-300 italic' : ''}
                    />
                </div>
            )}
        </div>

        {/* 関連タイル（Cosense形式: 1hopのミニチュアを流し、2hopは中間カードごとのグループ。見出しは中間カードへの小さなタイトルリンク、グループ内は画面3行分まで） */}
        {(relatedTiles.hop1.length > 0 || relatedTiles.groups.length > 0) && (
          <div className="mt-4 pt-6 border-t border-stone-200">
            {relatedTiles.hop1.length > 0 && (
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3 items-stretch">
                {relatedTiles.hop1.map(t => (
                  <RelatedTile
                    key={t.title}
                    card={t.card}
                    title={t.title}
                    direction={t.direction}
                    mentionTarget={initialCard?.title}
                    onClick={(term, e) => {
                      // バックリンク（内向き/相互）経由の遷移では、遷移先で自カードへの言及箇所へスクロールさせる
                      if ((t.direction === 'in' || t.direction === 'mutual') && t.card && initialCard?.title) {
                        pendingMentionRef.current = { cardId: t.card.id, title: initialCard.title, at: Date.now() };
                      }
                      onNavigate(term, e);
                    }}
                  />
                ))}
              </div>
            )}
            {relatedTiles.groups.map(g => {
              const limit = (isLgScreen ? 3 : 2) * 3; // 画面3行分（モバイル2列×3 / PC3列×3）
              const expanded = expandedGroups.has(g.mid.title);
              const visible = expanded ? g.tiles : g.tiles.slice(0, limit);
              return (
                <div key={g.mid.id} className="mt-5">
                  <button
                    type="button"
                    onClick={(e) => onNavigate(g.mid.title, e)}
                    className="flex items-center gap-1.5 text-[13px] font-medium text-stone-500 hover:text-stone-700 hover:underline mb-2 max-w-full"
                  >
                    <Link2 size={13} className="shrink-0" />
                    <span className="truncate">{g.mid.title}</span>
                  </button>
                  <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3 items-stretch">
                    {visible.map(c => (
                      <RelatedTile
                        key={c.id}
                        card={c}
                        title={c.title}
                        direction={null}
                        onClick={onNavigate}
                      />
                    ))}
                  </div>
                  {g.tiles.length > limit && (
                    <button
                      type="button"
                      onClick={() => setExpandedGroups(prev => {
                        const next = new Set(prev);
                        if (next.has(g.mid.title)) next.delete(g.mid.title); else next.add(g.mid.title);
                        return next;
                      })}
                      className="mt-2 text-xs text-stone-400 hover:text-stone-600 underline"
                    >
                      {expanded ? '折りたたむ' : `すべて表示（あと${g.tiles.length - limit}件）`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});