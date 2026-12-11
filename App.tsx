import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Card, CardType, ViewMode, PoicStats, SortOrder } from './types';
import { generateId, getRelativeDateLabel, formatDate, formatTimestampByPattern, cleanupDeletedCards } from './utils';
import { uploadToDropbox, downloadFromDropbox, isAuthenticated, isAuthenticatedAsync, logout, initiateAuth, handleAuthCallback, uploadCardToDropbox, deleteCardFromDropbox, permanentlyDeleteCardFromDropbox, renameCardInDropbox, resetDropboxCursor } from './utils/dropbox';
import type { SyncMetadata } from './types';
import { idbStorage, migrateFromLocalStorage } from './utils/indexedDB';
import { CardItem } from './components/CardItem';
import { Editor } from './components/Editor';
import type { EditorHandle } from './components/Editor';
import { SettingsModal } from './components/SettingsModal'; 
import { 
  Library, 
  Layers, 
  CheckSquare, 
  Search, 
  Plus, 
  Filter,
  Menu,
  X,
  Dices,
  Home,
  Copy,
  MousePointerClick as SelectIcon,
  Trash2,
  Square,
  AlertTriangle,
  Tag,
  Cloud,
  RefreshCw,
  Settings,
  CheckCheck,
  Pin,
  ArrowRightFromLine,
  Pencil,
  Check,
  ChevronLeft,
  ChevronRight,
  ArrowUp
} from 'lucide-react';

// Enhanced initial data with 10 varied cards
const INITIAL_CARDS: Card[] = [
  {
    id: '10',
    type: CardType.Record,
    title: '朝の振り返り',
    body: '雨が窓を優しく叩いている。\n\n08:30 コーディングには最適な天気だ。\n\n今日はスタッキングアニメーションの実装に集中しよう。',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    stacks: ['Journal']
  },
  {
    id: '20',
    type: CardType.Reference,
    title: 'ショートカットキー',
    body: 'カード一覧\nn: 新規作成\ns: 同期\nd: すべてのカードに切り替え\ng: GTDタスクに切り替え\nカードをctrl+クリック: 右側に展開\n\nカード編集中\nctrl+enter, esc: モーダルを閉じる\nalt+t: タイムスタンプ挿入',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    stacks: []
  },
];

export default function App() {
  // --- State ---
  const [cards, setCards] = useState<Card[]>(INITIAL_CARDS);
  const [isLoading, setIsLoading] = useState(true);
  const mainScrollRef = useRef<HTMLDivElement>(null);
  
  const [viewMode, setViewMode] = useState<ViewMode>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeStack, setActiveStack] = useState<string | null>(null);
  const [activeType, setActiveType] = useState<CardType | null>(null);

  const [sortOrder, setSortOrder] = useState<SortOrder>(() => {
    const saved = localStorage.getItem('poic-sort-order');
    return (saved as SortOrder) || 'created-desc';
  });
  
  const [isSidebarOpen, setIsSidebarOpen] = useState(false); 
  const [isDesktopSidebarOpen, setIsDesktopSidebarOpen] = useState(() => {
      const saved = localStorage.getItem('poic-sidebar-state');
      return saved !== null ? JSON.parse(saved) : true;
  });
  
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedCardIds, setSelectedCardIds] = useState<Set<string>>(new Set());
  const [showBatchDeleteConfirm, setShowBatchDeleteConfirm] = useState(false);
  
  const [showBatchTagModal, setShowBatchTagModal] = useState(false);
  const [batchTagInput, setBatchTagInput] = useState('');
  const [renamingStack, setRenamingStack] = useState<string | null>(null);
  const [renameStackInput, setRenameStackInput] = useState('');

  // Editor State
  const [activeModalCardId, setActiveModalCardId] = useState<string | null>(null);
  const [activeSideCardId, setActiveSideCardId] = useState<string | null>(null);
  
  const [phantomCards, setPhantomCards] = useState<Map<string, Partial<Card>>>(new Map());

  // カード間移動の履歴（パンくず表示・「戻る」用）。モーダル／サイドパネルで個別に持つ
  const [modalNavTrail, setModalNavTrail] = useState<string[]>([]);
  const [sideNavTrail, setSideNavTrail] = useState<string[]>([]);

  const [dropboxToken, setDropboxToken] = useState<string | null>(localStorage.getItem('dropbox_access_token'));
  const [isDropboxConnected, setIsDropboxConnected] = useState(isAuthenticated());
  const [isSyncing, setIsSyncing] = useState(false);
  // 同期失敗の可視化用。失敗が解消するまで同期アイコンのバッジとサイドバーに残る
  const [syncError, setSyncError] = useState<string | null>(null);
  // 一時的な通知（同期結果・削除undo）。actionLabel がある時だけボタンを出す
  const [toast, setToast] = useState<{ message: string; actionLabel?: string; onAction?: () => void } | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((message: string, actionLabel?: string, onAction?: () => void, durationMs = 3000) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast({ message, actionLabel, onAction });
    toastTimeoutRef.current = setTimeout(() => setToast(null), durationMs);
  }, []);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [dateFormat, setDateFormat] = useState<string>(() => {
    return localStorage.getItem('poic-date-format') || 'YYYY/MM/DD ddd HH:mm';
  });

  const [syncMetadata, setSyncMetadata] = useState<SyncMetadata>({
    lastSyncTime: 0,
    localChanges: []
  });
  const modalEditorRef = useRef<EditorHandle>(null);
  const sideEditorRef = useRef<EditorHandle>(null);
  const modalBackdropMouseDownRef = useRef(false);

  // --- Memos ---
  const getCardData = (id: string | null): Card | undefined => {
      if (!id) return undefined;
      if (phantomCards.has(id)) return phantomCards.get(id) as Card;
      const card = cards.find(c => c.id === id);
      return card?.isDeleted ? undefined : card;
  };

  const activeModalCard = useMemo(() => getCardData(activeModalCardId), [activeModalCardId, cards, phantomCards]);
  const activeSideCard = useMemo(() => getCardData(activeSideCardId), [activeSideCardId, cards, phantomCards]);

  const activeFocusCard = activeModalCard || activeSideCard;
  
  // Backlinks for Modal（2-hop links付き）
  const modalBacklinks = useMemo(() => {
      if (!activeModalCard || !activeModalCard.title) return [];
      const escapedTitle = activeModalCard.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\[\\[${escapedTitle}\\]\\]`, 'i');
      
      const backlinkedCards = cards.filter(c => 
        !c.isDeleted && c.id !== activeModalCard.id && regex.test(c.body)
      );
      
      // 各バックリンクカードから出ているリンクを抽出
      return backlinkedCards.map(card => {
        const linkMatches = card.body.match(/\[\[([^\]]+)\]\]/g) || [];
        const linkedTitles = linkMatches
          .map(match => match.slice(2, -2))
          .filter(title => title !== activeModalCard.title && title !== card.title);
        
        return {
          ...card,
          outgoingLinks: Array.from(new Set(linkedTitles)) // 重複除去
        };
      });
  }, [activeModalCard, cards]);

  // Backlinks for Side Panel（2-hop links付き）
  const sideBacklinks = useMemo(() => {
      if (!activeSideCard || !activeSideCard.title) return [];
      const escapedTitle = activeSideCard.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\[\\[${escapedTitle}\\]\\]`, 'i');
      
      const backlinkedCards = cards.filter(c => 
        !c.isDeleted && c.id !== activeSideCard.id && regex.test(c.body)
      );
      
      return backlinkedCards.map(card => {
        const linkMatches = card.body.match(/\[\[([^\]]+)\]\]/g) || [];
        const linkedTitles = linkMatches
          .map(match => match.slice(2, -2))
          .filter(title => title !== activeSideCard.title && title !== card.title);
        
        return {
          ...card,
          outgoingLinks: Array.from(new Set(linkedTitles))
        };
      });
  }, [activeSideCard, cards]);

  const allStacks = useMemo(() => {
    const stackMap = new Map<string, number>();
    cards.forEach(c => {
        if (!c.isDeleted) {
            c.stacks?.forEach(s => {
                stackMap.set(s, (stackMap.get(s) || 0) + 1);
            });
        }
    });
    return Array.from(stackMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([name, count]) => ({ name, count }));
  }, [cards]);
  
  const allTitles = useMemo(() => {
      return Array.from(new Set(cards.filter(c => !c.isDeleted).map(c => c.title)));
  }, [cards]);
  
  const commonStacks = useMemo(() => {
      const stacks = new Set<string>();
      cards.forEach(c => {
          if (!c.isDeleted && selectedCardIds.has(c.id)) {
              c.stacks?.forEach(s => stacks.add(s));
          }
      });
      return Array.from(stacks).sort();
  }, [cards, selectedCardIds]);

  const stats: PoicStats = useMemo(() => ({
    total: cards.filter(c => !c.isDeleted).length,
    record: cards.filter(c => !c.isDeleted && c.type === CardType.Record).length,
    discovery: cards.filter(c => !c.isDeleted && c.type === CardType.Discovery).length,
    gtdActive: cards.filter(c => !c.isDeleted && c.type === CardType.GTD && !c.completed).length,
    gtdTotal: cards.filter(c => !c.isDeleted && c.type === CardType.GTD).length,
    reference: cards.filter(c => !c.isDeleted && c.type === CardType.Reference).length,
  }), [cards]);

  const filteredCards = useMemo(() => {
    let result = cards.filter(c => !c.isDeleted);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(c => 
        c.title.toLowerCase().includes(q) || 
        c.body.toLowerCase().includes(q) ||
        c.stacks?.some(s => s.toLowerCase().includes(q))
      );
    }
    if (viewMode === 'Stack' && activeStack) {
      result = result.filter(c => c.stacks?.includes(activeStack));
    } else if (viewMode === 'GTD') {
      result = result.filter(c => c.type === CardType.GTD);
    } else if (viewMode === 'Type' && activeType) {
        result = result.filter(c => c.type === activeType);
    }
    
    // 並び順の適用
    if (viewMode === 'GTD') {
      // GTDモードは期限ベースの並び順を維持
      result = [...result].sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return a.dueDate - b.dueDate;
      });
    } else {
      // その他のモードでは選択された並び順を適用
      result = [...result].sort((a, b) => {
        switch (sortOrder) {
          case 'created-desc':
            return b.createdAt - a.createdAt;
          case 'created-asc':
            return a.createdAt - b.createdAt;
          case 'updated-desc':
            return b.updatedAt - a.updatedAt;
          case 'updated-asc':
            return a.updatedAt - b.updatedAt;
          default:
            return b.createdAt - a.createdAt;
        }
      });
    }
    return result;
  }, [cards, viewMode, activeStack, activeType, searchQuery, sortOrder]);

  const { pinnedCards, unpinnedCards } = useMemo(() => {
      const pinned: Card[] = [];
      const unpinned: Card[] = [];

      filteredCards.forEach(card => {
          if (card.isPinned) {
              pinned.push(card);
          } else {
              unpinned.push(card);
          }
      });

      pinned.sort((a, b) => {
          const timeA = typeof a.isPinned === 'number' ? a.isPinned : 0;
          const timeB = typeof b.isPinned === 'number' ? b.isPinned : 0;
          return timeA - timeB;
      });

      return { pinnedCards: pinned, unpinnedCards: unpinned };
  }, [filteredCards]);

  // モーダル外側の前後移動ボタン用（navigateCard と同じ並び順・移動可否）
  const modalNavOrdered = [...pinnedCards, ...unpinnedCards];
  const modalNavIndex = activeModalCardId ? modalNavOrdered.findIndex(c => c.id === activeModalCardId) : -1;
  const canModalNav = !!activeModalCard && modalNavIndex >= 0
    && !activeModalCardId?.startsWith('new-') && !activeModalCardId?.startsWith('phantom-');
  const hasModalPrev = modalNavIndex > 0;
  const hasModalNext = modalNavIndex >= 0 && modalNavIndex < modalNavOrdered.length - 1;

  const gtdGroups = useMemo(() => {
    if (viewMode !== 'GTD') return null;
    const groups: Record<string, Card[]> = {
      '期限切れ': [],
      '今日': [],
      '明日以降': [],
      '期限なし': [],
      '完了': []
    };
    unpinnedCards.forEach(card => {
      if (card.completed) {
        groups['完了'].push(card);
        return;
      }
      if (!card.dueDate) {
        groups['期限なし'].push(card);
        return;
      }
      const label = getRelativeDateLabel(card.dueDate);
      if (label === 'Overdue') groups['期限切れ'].push(card);
      else if (label === 'Today') groups['今日'].push(card);
      else if (label === 'Tomorrow') groups['明日以降'].push(card);
      else groups['明日以降'].push(card);
    });
    return groups;
  }, [unpinnedCards, viewMode]);

  // --- Effects ---
  useEffect(() => {
    localStorage.setItem('poic-sort-order', sortOrder);
  }, [sortOrder]);

  // モーダルが開いている間、背後のスクロールをロックする
  useEffect(() => {
    if (!activeModalCardId) return;

    const scrollY = mainScrollRef.current?.scrollTop ?? 0;

    const originalStyle = {
      overflow: document.body.style.overflow,
      position: document.body.style.position,
      top: document.body.style.top,
      left: document.body.style.left,
      right: document.body.style.right,
      width: document.body.style.width,
    };

    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.top = '0';
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';

    const handleTouchMove = (e: TouchEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.modal-scroll-area')) {
        return; // モーダル内部はそのまま許可
      }
      e.preventDefault();
    };

    document.addEventListener('touchmove', handleTouchMove, { passive: false });

    return () => {
      document.body.style.overflow = originalStyle.overflow;
      document.body.style.position = originalStyle.position;
      document.body.style.top = originalStyle.top;
      document.body.style.left = originalStyle.left;
      document.body.style.right = originalStyle.right;
      document.body.style.width = originalStyle.width;

      document.removeEventListener('touchmove', handleTouchMove);

      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = scrollY;
      }
    };
  }, [activeModalCardId]);

  // スマホで左端から右スワイプしたらサイドバーを開く
  useEffect(() => {
    const EDGE_THRESHOLD = 30;   // 画面左端から何pxまでをスワイプ開始エリアとするか
    const SWIPE_THRESHOLD = 50;  // 右方向に何px動いたらサイドバーを開くか
    const VERTICAL_LIMIT = 60;   // 縦方向の動きがこれを超えたらスクロールとみなしキャンセル

    let touchStartX = 0;
    let touchStartY = 0;
    let isTracking = false;

    const handleTouchStart = (e: TouchEvent) => {
      // md以上(タブレット/PC)では何もしない
      if (window.innerWidth >= 768) return;

      // モーダルやサイドバーが既に開いている場合は無効
      if (activeModalCardId || isSidebarOpen) return;

      const touch = e.touches[0];
      if (touch.clientX <= EDGE_THRESHOLD) {
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
        isTracking = true;
      } else {
        isTracking = false;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isTracking) return;

      const touch = e.touches[0];
      const deltaX = touch.clientX - touchStartX;
      const deltaY = Math.abs(touch.clientY - touchStartY);

      // 縦方向に大きく動いたらスクロール操作とみなしキャンセル
      if (deltaY > VERTICAL_LIMIT) {
        isTracking = false;
        return;
      }

      // 右方向への十分なスワイプを検知
      if (deltaX > SWIPE_THRESHOLD) {
        setIsSidebarOpen(true);
        isTracking = false;
      }
    };

    const handleTouchEnd = () => {
      isTracking = false;
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
    };
  }, [activeModalCardId, isSidebarOpen]);

  useEffect(() => {
  const initializeData = async () => {
      try {
      // LocalStorageからの自動マイグレーション
      const migrationKey = 'poic-migration-completed';
      const migrationDone = await idbStorage.getItem(migrationKey);
      
      if (!migrationDone) {
          await migrateFromLocalStorage([
          'poic-cards',
          'poic-sidebar-state', 
          'poic-date-format',
          'dropbox_access_token',
          'dropbox_refresh_token',
          'dropbox_expires_at'
          ]);
          await idbStorage.setItem(migrationKey, 'true');
      }

      // IndexedDBからデータ読み込み
      const saved = await idbStorage.getItem('poic-cards');
      if (saved) {
          setCards(JSON.parse(saved));
      }

      // その他の設定値も読み込み
      const sidebarState = await idbStorage.getItem('poic-sidebar-state');
      if (sidebarState !== null) {
          setIsDesktopSidebarOpen(JSON.parse(sidebarState));
      }

      const savedFormat = await idbStorage.getItem('poic-date-format');
      if (savedFormat) {
          setDateFormat(savedFormat);
      }

      const dropboxToken = await idbStorage.getItem('dropbox_access_token');
      if (dropboxToken) {
          setDropboxToken(dropboxToken);
      }

      } catch (error) {
      console.error('Failed to initialize data:', error);
      } finally {
      setIsLoading(false);
      }
  };

  initializeData();
  }, []);

  useEffect(() => { 
    setIsDropboxConnected(!!dropboxToken); 
  }, [dropboxToken]);

  useEffect(() => { 
    const initDropbox = async () => {
      const params = new URLSearchParams(window.location.search); 
      const code = params.get('code'); 
      
      if (code) { 
        setIsSyncing(true); 
        try {
          const token = await handleAuthCallback(code);
          setDropboxToken(token); 
          window.history.replaceState(null, '', window.location.pathname); 
          
          // 初回同期: ローカルのカードをアップロードしてからダウンロード
          const localCards = cards.filter(c => !c.isDeleted);
          if (localCards.length > 0) {
            await uploadToDropbox(localCards);
          }
          
          await syncDownload(token);
        } catch (err) {
          console.error('Auth failed', err); 
          alert('Dropbox認証に失敗しました。'); 
        } finally {
          setIsSyncing(false);
        }
      } else {
        // 認証済みかチェック
        const authenticated = await isAuthenticatedAsync();
        if (authenticated) {
          await syncDownload();
        }
      }
    };
    
    if (!isLoading) {
      initDropbox();
    }
  }, [isLoading]);

  // import from CardBoard
  useEffect(() => {
    // isLoadingがtrueの間は処理をスキップ
    if (isLoading) return;
    
    const params = new URLSearchParams(window.location.search);
    const importData = params.get('import');
    
    if (importData) {
      try {
        // Base64デコード
        const decoded = decodeURIComponent(atob(importData));
        const cardData = JSON.parse(decoded);
        
        // カードを追加
        const newCard: Card = {
          id: generateId(),
          type: cardData.type || CardType.Discovery,
          title: cardData.title || '無題',
          body: cardData.body || '',
          createdAt: cardData.createdAt || Date.now(),
          updatedAt: Date.now(),
          stacks: cardData.stacks || [],
          isDeleted: false,
          isPinned: false,
          completed: false
        };
        
        setCards(prev => {
          return [newCard, ...prev];
        });
        
        // 同期メタデータに追加
        setSyncMetadata(prev => ({
          ...prev,
          localChanges: [...new Set([...prev.localChanges, newCard.id])]
        }));
        
        // URLパラメータをクリーン
        window.history.replaceState({}, '', window.location.pathname);
        
        // カードを自動で開く
        setTimeout(() => {
          setActiveModalCardId(newCard.id);
        }, 300); // 少し長めに待つ
        
      } catch(err) {
        console.error('Failed to import card from CardBoard:', err);
        alert('CardBoardからのインポートに失敗しました: ' + err);
      }
    }
  }, [isLoading]); // isLoadingを依存配列に追加

  // import from URL scheme (?title=XXX&body=YYY)
  useEffect(() => {
    if (isLoading) return;

    const params = new URLSearchParams(window.location.search);
    const titleParam = params.get('title');
    const bodyParam = params.get('body') ?? '';

    if (!titleParam) return;

    // すぐにURLをクリーン
    window.history.replaceState({}, '', window.location.pathname);

    // 同名カードが既存なら開くだけ
    const existingCard = cards.find(c => !c.isDeleted && c.title === titleParam);
    if (existingCard) {
      setTimeout(() => setActiveModalCardId(existingCard.id), 300);
      return;
    }

    // 新規カードを作成
    const newCard: Card = {
      id: generateId(),
      type: CardType.Record,
      title: titleParam,
      body: bodyParam,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      stacks: [],
      isDeleted: false,
      isPinned: false,
      completed: false,
    };

    setCards(prev => [newCard, ...prev]);
    setSyncMetadata(prev => ({
      ...prev,
      localChanges: [...new Set([...prev.localChanges, newCard.id])],
    }));
    setTimeout(() => setActiveModalCardId(newCard.id), 300);
  }, [isLoading]);

  useEffect(() => {
    if (isLoading) return; // 初期化中はスキップ
    idbStorage.setItem('poic-cards', JSON.stringify(cards)).catch(err => {
      console.error('Failed to save cards:', err);
    });
  }, [cards, isLoading]);
  useEffect(() => { 
      if (!dropboxToken || isLoading) return;
      if (syncMetadata.localChanges.length === 0) return; // 変更がある時だけ

      const timeoutId = setTimeout(async () => {
        try {
          const cleanedCards = cleanupDeletedCards(cards, 30);
          
          if (cleanedCards.length !== cards.length) {
            const deletedCards = cards.filter(c => 
              !cleanedCards.find(cc => cc.id === c.id)
            );
            
            for (const card of deletedCards) {
              try {
                await permanentlyDeleteCardFromDropbox(card);
              } catch (error) {
                console.error(`Failed to permanently delete card ${card.id}:`, error);
              }
            }
            
            setCards(cleanedCards);
            return;
          }

          if (syncMetadata.localChanges.length > 0) {
            const changedCards = cleanedCards.filter(c =>
              syncMetadata.localChanges.includes(c.id)
            );

            const failedIds: string[] = [];
            const deletedCards = changedCards.filter(c => c.isDeleted);
            for (const card of deletedCards) {
              try {
                await deleteCardFromDropbox(card);
              } catch (error) {
                console.error(`Failed to upload deleted card ${card.id}:`, error);
                failedIds.push(card.id);
              }
            }

            const activeCards = changedCards.filter(c => !c.isDeleted);
            for (const card of activeCards) {
              try {
                await uploadCardToDropbox(card);
              } catch (error) {
                console.error(`Failed to upload card ${card.id}:`, error);
                failedIds.push(card.id);
              }
            }

            if (failedIds.length > 0) {
              setSyncError(`${failedIds.length}件のアップロードに失敗しました`);
            } else {
              setSyncError(null);
            }
            // 成功した分だけ未送信から外す。失敗分は残して次回（手動同期・次の編集）に再試行する。
            // 内容が変わらない場合は state を更新せず、自動再試行の無限ループを防ぐ
            setSyncMetadata(prev => {
              const remaining = prev.localChanges.filter(id => failedIds.includes(id));
              const unchanged = remaining.length === prev.localChanges.length;
              if (unchanged && failedIds.length > 0) return prev;
              return {
                ...prev,
                lastSyncTime: Date.now(),
                localChanges: remaining
              };
            });
          }
        } catch (error) {
          console.error('Sync error:', error);
          setSyncError('同期に失敗しました');
          if (error instanceof Error && (error.message.includes('Token refresh failed') || error.message.includes('Unauthorized'))) {
            handleDisconnectDropbox();
          }
        }
      }, 10000);

      return () => clearTimeout(timeoutId); 
  }, [syncMetadata.localChanges, dropboxToken, isLoading]);

  // j/k/r 移動ロジックを共通関数化（キーボードとスワイプ両方から呼べるようにする）
  const navigateCard = useCallback((direction: 'next' | 'prev' | 'random') => {
    const openCardId = activeModalCardId || activeSideCardId;
    if (!openCardId) return;

    // 新規作成中・phantom カードでは移動しない
    if (openCardId.startsWith('new-') || openCardId.startsWith('phantom-')) return;

    // 切り替え前に現在の編集内容を強制保存
    if (activeModalCardId) {
      modalEditorRef.current?.flushSave();
    } else {
      sideEditorRef.current?.flushSave();
    }

    // 表示順：ピン留め → 通常カード
    const orderedCards = [...pinnedCards, ...unpinnedCards];
    const currentIndex = orderedCards.findIndex(c => c.id === openCardId);
    if (currentIndex === -1) return;

    let nextIndex: number;

    if (direction === 'random') {
      if (orderedCards.length <= 1) return;
      const candidates = orderedCards
        .map((_, i) => i)
        .filter(i => i !== currentIndex);
      nextIndex = candidates[Math.floor(Math.random() * candidates.length)];
    } else {
      nextIndex =
        direction === 'next'
          ? Math.min(currentIndex + 1, orderedCards.length - 1)
          : Math.max(currentIndex - 1, 0);
      if (nextIndex === currentIndex) return;
    }

    const nextCard = orderedCards[nextIndex];

    // j/k/r・スワイプは一覧順の移動でリンクを辿った経路ではないので、
    // パンくず履歴は記録せずクリアする（パンくず／戻るボタンはリンク移動の時だけ出す）
    if (activeModalCardId) {
      setModalNavTrail([]);
      setActiveModalCardId(nextCard.id);
    } else {
      setSideNavTrail([]);
      setActiveSideCardId(nextCard.id);
    }
  }, [activeModalCardId, activeSideCardId, pinnedCards, unpinnedCards]);

  useEffect(() => { 
    const handleKeyDown = (e: KeyboardEvent) => { 
      // 編集中（INPUT/TEXTAREA にフォーカスあり）はスキップ
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return; 

      // ─────────────────────────────────────────────
      // モーダル表示中の ↑ / ↓ / PageUp / PageDown :
      // フォーカスがモーダル外（裏の一覧のカード等）にあると、キー入力が裏の一覧を
      // スクロールしてしまうので、モーダル内のスクロール領域へ振り替える。
      // フォーカスがスクロール領域内にあるときは通常のスクロールに任せる
      // ─────────────────────────────────────────────
      if (activeModalCardId && (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp' || e.key === 'PageDown')) {
        const target = e.target as HTMLElement;
        if (!target.closest('.modal-scroll-area')) {
          const scroller = document.querySelector('[data-modal-overlay] .modal-scroll-area');
          if (scroller) {
            e.preventDefault();
            if (e.key === 'ArrowDown') scroller.scrollTop += 40;
            else if (e.key === 'ArrowUp') scroller.scrollTop -= 40;
            else if (e.key === 'PageDown') scroller.scrollTop += scroller.clientHeight;
            else scroller.scrollTop -= scroller.clientHeight;
          }
        }
        return;
      }

      // ─────────────────────────────────────────────
      // j / k / r / ← / → : カードが開いているとき前後・ランダムに移動
      // （←→はモーダル外側の前後ボタンと同じ向き：←=前、→=次）
      // ─────────────────────────────────────────────
      const openCardId = activeModalCardId || activeSideCardId;
      if ((e.key === 'j' || e.key === 'k' || e.key === 'r' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') && openCardId) {
        // 新規作成中・phantom カードでは移動しない
        if (openCardId.startsWith('new-') || openCardId.startsWith('phantom-')) return;

        e.preventDefault();

        if (e.key === 'r') {
          navigateCard('random');
        } else if (e.key === 'j' || e.key === 'ArrowRight') {
          navigateCard('next');
        } else {
          navigateCard('prev');
        }
        return;
      }

      // ─────────────────────────────────────────────
      // 以下は既存の処理（カードが開いているときはスキップ）
      // ─────────────────────────────────────────────
      if (activeModalCardId) return;

      // r: 一覧表示時はランダムボタンと同じ（ランダムなカードへスクロール＋ハイライト）
      if (e.key === 'r') {
        e.preventDefault();
        handleRandomCard();
      }

      // n: 新規カード作成
      if (e.key === 'n') { 
        e.preventDefault();
        openNewCardEditor();
      }

      // s: Dropbox同期
      if (e.key === 's' && isDropboxConnected) {
        e.preventDefault();
        handleManualSync();
      }

      // d: すべてのカード画面
      if (e.key === 'd') {
        e.preventDefault();
        handleHome();
      }

      // g: GTDタスク画面
      if (e.key === 'g') {
        e.preventDefault();
        handleViewChange('GTD');
      }
    }; 
    window.addEventListener('keydown', handleKeyDown); 
    return () => window.removeEventListener('keydown', handleKeyDown); 
  }, [activeModalCardId, activeSideCardId, isDropboxConnected, viewMode, searchQuery, activeStack, activeType, navigateCard, filteredCards]);

  const handleDateFormatChange = (format: string) => {
    setDateFormat(format);
    idbStorage.setItem('poic-date-format', format);
  };

  // 設定からの全カード削除。通常の削除と同じ論理削除（tombstone）で全件を処理し、
  // localChanges に登録して自動アップロードで Dropbox 側にも削除を伝播させる。
  // ファイルの完全削除は既存の30日後クリーンアップに任せる。
  const handleDeleteAllCards = () => {
    const now = Date.now();
    const activeIds = cards.filter(c => !c.isDeleted).map(c => c.id);
    if (activeIds.length === 0) return;
    setCards(prev => prev.map(c => c.isDeleted ? c : { ...c, isDeleted: true, deletedAt: now, updatedAt: now }));
    setSyncMetadata(prev => ({
      ...prev,
      localChanges: [...new Set([...prev.localChanges, ...activeIds])]
    }));
    setPhantomCards(new Map());
    setActiveModalCardId(null);
    setActiveSideCardId(null);
    setSelectedCardIds(new Set());
    setIsSelectionMode(false);
  };

  // 設定からのエクスポート。削除されていない全カードを JSON でダウンロードする。
  const handleExportCards = () => {
    const activeCards = cards.filter(c => !c.isDeleted);
    const data = {
      app: 'd-PoIC',
      exportedAt: new Date().toISOString(),
      cardCount: activeCards.length,
      cards: activeCards
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `d-poic-export-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // このデバイスのデータだけ初期化。カード本体と同期カーソルを消して再読み込みし、
  // 起動時のフルダウンロードで Dropbox から取り直す。トークンと表示設定は残す。
  const handleResetLocalData = async () => {
    await idbStorage.removeItem('poic-cards');
    await resetDropboxCursor();
    window.location.reload();
  };
  const toggleSidebar = () => {
    if (window.innerWidth >= 768) {
      const newState = !isDesktopSidebarOpen;
      setIsDesktopSidebarOpen(newState);
      idbStorage.setItem('poic-sidebar-state', JSON.stringify(newState));
    } else {
      setIsSidebarOpen(!isSidebarOpen);
    }
  };
  
  // --- Dropbox Helpers ---
  // 最後にダウンロード同期を試みた時刻。復帰時の自動同期の間引き（5分）に使う。
  const lastDownloadAtRef = useRef(0);

  const syncDownload = async (forceFullSync: boolean = false) => { 
    setIsSyncing(true);
    lastDownloadAtRef.current = Date.now();
    try {
      if (forceFullSync) {
        await resetDropboxCursor();
      }

      const remoteCards = await downloadFromDropbox(forceFullSync);
      if (remoteCards.length === 0 && !forceFullSync) {
        console.log('syncDownload: no remote changes');
        if (syncMetadata.localChanges.length === 0) setSyncError(null);
        setSyncMetadata(prev => ({ ...prev, lastSyncTime: Date.now() }));
        return;
      }

      if (remoteCards && Array.isArray(remoteCards)) {
        setCards(prevCards => {
          const mergedMap = new Map<string, Card>();
          
          prevCards.forEach(c => {
            if (!c.isDeleted) {
              mergedMap.set(c.id, c);
            }
          });
          
          remoteCards.forEach((rc: Card) => {
            const local = mergedMap.get(rc.id);
            if (!local) {
              mergedMap.set(rc.id, rc);
            } else {
              const localTime = local.updatedAt;
              const remoteTime = rc.updatedAt;
              
              if (remoteTime > localTime) {
                mergedMap.set(rc.id, rc);
              } else if (remoteTime < localTime) {
                uploadCardToDropbox(local).catch(err => {
                  console.error('Failed to sync local version to Dropbox:', err);
                });
              }
            }
          });
          
          const merged = Array.from(mergedMap.values());
          return merged;
        });
      }
      
      // ダウンロード成功で未送信（アップロード待ち）を消さない。
      // アップロード失敗の表示も、未送信が残っている間は消さない
      if (syncMetadata.localChanges.length === 0) setSyncError(null);
      setSyncMetadata(prev => ({
        ...prev,
        lastSyncTime: Date.now()
      }));

      console.log('syncDownload completed');
    } catch (error) {
      console.error('Dropbox Sync Error:', error);
      setSyncError('ダウンロードに失敗しました');
      if (error instanceof Error && (error.message.includes('Unauthorized') || error.message.includes('401'))) {
        handleDisconnectDropbox();
      }
    } finally {
      setIsSyncing(false); 
    } 
  };

  const syncUpload = async (token: string, data: Card[]) => { if (!isDropboxConnected) return; setIsSyncing(true); try { await uploadToDropbox(data); setSyncError(null); } catch (error) { console.error('Dropbox Upload Error:', error); setSyncError('アップロードに失敗しました'); if (error instanceof Error && (error.message.includes('Token refresh failed') || error.message.includes('Unauthorized'))) { handleDisconnectDropbox(); } } finally { setIsSyncing(false); } };

  const handleManualSync = async (forceFullSync: boolean = false) => {
    setIsSyncing(true);
    try {
      console.log(forceFullSync ? 'Full sync started' : 'Manual sync started');

      if (forceFullSync) {
        const allCards = cards;
        let failCount = 0;
        for (const card of allCards) {
          try {
            if (card.isDeleted) {
              await deleteCardFromDropbox(card);
            } else {
              await uploadCardToDropbox(card);
            }
          } catch (error) {
            console.error(`Failed to upload ${card.id}:`, error);
            failCount++;
          }
        }
        await syncDownload(true);
        if (failCount > 0) {
          setSyncError(`${failCount}件のアップロードに失敗しました`);
          showToast(`同期に失敗しました（${failCount}件）`);
        } else {
          setSyncError(null);
          setSyncMetadata(prev => ({ ...prev, lastSyncTime: Date.now(), localChanges: [] }));
          showToast('同期しました');
        }
        return;
      }

      // 1. localChanges に記録された変更カードをアップロード
      const failedIds: string[] = [];
      if (syncMetadata.localChanges.length > 0) {
        const changedCards = cards.filter(c =>
          syncMetadata.localChanges.includes(c.id)
        );

        const deletedCards = changedCards.filter(c => c.isDeleted);
        for (const card of deletedCards) {
          try {
            await deleteCardFromDropbox(card);
          } catch (error) {
            console.error(`Failed to upload deleted card ${card.id}:`, error);
            failedIds.push(card.id);
          }
        }

        const activeCards = changedCards.filter(c => !c.isDeleted);
        for (const card of activeCards) {
          try {
            await uploadCardToDropbox(card);
          } catch (error) {
            console.error(`Failed to upload card ${card.id}:`, error);
            failedIds.push(card.id);
          }
        }
      }

      // 2. デルタダウンロード（cursor以降の変更分のみ取得）
      await syncDownload(false);

      // 成功した分だけ未送信から外し、失敗分は残して再試行できるようにする
      setSyncMetadata(prev => ({
        ...prev,
        lastSyncTime: Date.now(),
        localChanges: prev.localChanges.filter(id => failedIds.includes(id))
      }));

      if (failedIds.length > 0) {
        setSyncError(`${failedIds.length}件のアップロードに失敗しました`);
        showToast(`同期に失敗しました（${failedIds.length}件）`);
      } else {
        setSyncError(null);
        showToast('同期しました');
      }

      console.log('Manual sync completed');
    } catch (error) {
      console.error('Manual sync error:', error);
      setSyncError('同期に失敗しました');
      showToast('同期に失敗しました');
    } finally {
      setIsSyncing(false);
    }
  };

  // 画面復帰時の自動ダウンロード。タブ/アプリ切り替えのたびに走らないよう、
  // 最後のダウンロードから5分以上経っている時だけ差分同期する。
  // PWA（iOS）では visibilitychange が復帰の合図として安定して発火し、
  // プロセスが殺されていた場合は再起動時の初期同期が代わりを務める。
  const syncDownloadRef = useRef(syncDownload);
  syncDownloadRef.current = syncDownload;
  const isSyncingRef = useRef(false);
  useEffect(() => { isSyncingRef.current = isSyncing; }, [isSyncing]);
  useEffect(() => {
    if (!isDropboxConnected) return;
    const AUTO_DOWNLOAD_INTERVAL = 5 * 60 * 1000;
    const handler = () => {
      if (document.visibilityState !== 'visible') return;
      if (isSyncingRef.current) return;
      if (Date.now() - lastDownloadAtRef.current < AUTO_DOWNLOAD_INTERVAL) return;
      syncDownloadRef.current();
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [isDropboxConnected]);

  const handleConnectDropbox = () => { initiateAuth(); };
  const handleDisconnectDropbox = () => { logout(); setIsDropboxConnected(false); setDropboxToken(null); };

  // --- Actions ---
  const openEditCardEditor = (card: Card, e?: React.MouseEvent) => {
    if (isSelectionMode) {
        handleSelectCard(card.id);
        return;
    }
    
    const isMultiOpen = e?.metaKey || e?.ctrlKey;

    if (isMultiOpen) {
        if (activeSideCardId) {
            setSideNavTrail(prev => recordNavigation(prev, activeSideCardId, card.id));
        } else {
            setSideNavTrail([]);
        }
        setActiveSideCardId(card.id);
        // Don't close modal if open? No, typically focus shifts.
        // User preference: "Ctrl+Click opens right. Normal click opens focused mode on left."
        // Let's assume we want to focus on the new right card, so maybe close left modal?
        // Or keep it open? Let's keep it open if the user is just referencing.
        // Actually, let's stick to: Ctrl+click = side panel update. Normal click = modal update.
        // If modal is open, normal click replaces modal content.
    } else {
        if (activeModalCardId) {
            setModalNavTrail(prev => recordNavigation(prev, activeModalCardId, card.id));
        } else {
            setModalNavTrail([]);
        }
        setActiveModalCardId(card.id);
    }
  };

  const openNewCardEditor = () => {
      const tempId = `new-${Date.now()}`;
      const newPhantom: Partial<Card> = { id: tempId, type: CardType.Record, title: '', body: '', createdAt: Date.now(), updatedAt: Date.now(), stacks: [], isDeleted: false, isPinned: false };
      setPhantomCards(prev => new Map(prev).set(tempId, newPhantom));
      setModalNavTrail([]);
      setActiveModalCardId(tempId);
  };

  // 移動履歴の更新：fromId を末尾に積む。toId が既に履歴内にある場合はそこまで巻き戻す（ブラウザ履歴式）
  const recordNavigation = (prev: string[], fromId: string | null, toId: string): string[] => {
      if (!fromId || fromId === toId) return prev;
      const idx = prev.indexOf(toId);
      const base = idx >= 0 ? prev.slice(0, idx) : prev;
      return [...base, fromId].slice(-20);
  };

  // 履歴ID列を表示用（タイトル付き）に解決する。削除済み・存在しないカードは落とす
  const resolveNavTrail = (trail: string[]): { id: string; title: string }[] => {
      const resolved: { id: string; title: string }[] = [];
      for (const id of trail) {
          const card = cards.find(c => c.id === id && !c.isDeleted);
          if (card) { resolved.push({ id, title: card.title }); continue; }
          const phantom = phantomCards.get(id);
          if (phantom && phantom.title) resolved.push({ id, title: phantom.title });
      }
      return resolved;
  };

  // パンくずクリック：そのカードまで戻る（履歴はそこより前だけ残す）
  const handleTrailJump = (surface: 'modal' | 'side', targetId: string) => {
      if (surface === 'modal') {
          const idx = modalNavTrail.indexOf(targetId);
          if (idx < 0) return;
          modalEditorRef.current?.flushSave();
          setActiveModalCardId(targetId);
          setModalNavTrail(modalNavTrail.slice(0, idx));
      } else {
          const idx = sideNavTrail.indexOf(targetId);
          if (idx < 0) return;
          sideEditorRef.current?.flushSave();
          setActiveSideCardId(targetId);
          setSideNavTrail(sideNavTrail.slice(0, idx));
      }
  };

  const handleLinkClick = (term: string, e?: React.MouseEvent) => {
    if (term.startsWith('#')) {
        setSearchQuery(term); setViewMode('All'); setActiveStack(null); setIsSidebarOpen(false); setModalNavTrail([]); setActiveModalCardId(null); return;
    }

    const targetCard = cards.find(c => !c.isDeleted && c.title.toLowerCase() === term.toLowerCase());
    let targetId = targetCard?.id;
    
    if (!targetId) {
        targetId = `phantom-${Date.now()}`;
        setPhantomCards(prev => new Map(prev).set(targetId!, {
            id: targetId, title: term, type: CardType.Record, body: '', createdAt: Date.now(), updatedAt: Date.now(), stacks: [], isDeleted: false, isPinned: false
        }));
    }

    const isMultiOpen = e?.metaKey || e?.ctrlKey;

    if (isMultiOpen) {
        setSideNavTrail(prev => recordNavigation(prev, activeSideCardId, targetId));
        setActiveSideCardId(targetId);
    } else {
        if (activeModalCardId) {
            setModalNavTrail(prev => recordNavigation(prev, activeModalCardId, targetId));
            setActiveModalCardId(targetId);
        } else if (activeSideCardId) {
            setSideNavTrail(prev => recordNavigation(prev, activeSideCardId, targetId));
            setActiveSideCardId(targetId);
        } else {
            setModalNavTrail([]);
            setActiveModalCardId(targetId);
        }
    }
  };

  const handleMoveToSide = (id: string) => {
      setSideNavTrail(modalNavTrail);
      setModalNavTrail([]);
      setActiveSideCardId(id);
      setActiveModalCardId(null);
  };

  const handleCloseModal = () => {
      if (activeModalCardId && phantomCards.has(activeModalCardId)) {
          const phantomCard = phantomCards.get(activeModalCardId);
          
          // Phantomは本文がある場合のみ保存する
          if (phantomCard && phantomCard.body?.trim()) {
              handleSaveCard(phantomCard, false);
          }
          
          // phantomCardsから削除
          setPhantomCards(prev => { const n = new Map(prev); n.delete(activeModalCardId); return n; });
      }
      setModalNavTrail([]);
      setActiveModalCardId(null);
  };

  const handleCloseSide = () => {
    if (activeSideCardId && phantomCards.has(activeSideCardId)) {
        const phantomCard = phantomCards.get(activeSideCardId);
        
        // 本文がある場合のみ保存する
        if (phantomCard && phantomCard.body?.trim()) {
            handleSaveCard(phantomCard, false);
        }
        
        setPhantomCards(prev => { const n = new Map(prev); n.delete(activeSideCardId); return n; });
    }
    setSideNavTrail([]);
    setActiveSideCardId(null);
  };

  const handleSaveCard = (cardData: Partial<Card>, shouldClose = true) => {
      const currentId = cardData.id; 
      if (!currentId) return;

      // phantom カードで本文が空の場合は保存しない
      const isPhantom = currentId.startsWith('phantom-');
      if (isPhantom && !cardData.body?.trim()) {
          console.log('Skipping save: phantom card with no body content');
          return;
      }

      // タイトルの重複チェック（新規作成時とタイトル変更時）
      if (cardData.title && cardData.title.trim()) {
          const titleExists = cards.some(c => 
              c.title === cardData.title && 
              c.id !== currentId && 
              !c.isDeleted
          );

          if (titleExists) {
              alert('同じタイトルのカードが既に存在します。別のタイトルを使用してください。');
              return;
          }
      }

      let actualSavedId = currentId;

      if (phantomCards.has(currentId)) {
          const existingIndex = cards.findIndex(c => c.id === currentId);

          if (existingIndex === -1) {
              const newId = generateId();
              actualSavedId = newId;
              const newCard: Card = {
                  id: newId,
                  type: cardData.type || CardType.Record,
                  title: cardData.title || '無題',
                  body: cardData.body || '',
                  createdAt: cardData.createdAt || Date.now(),
                  updatedAt: Date.now(),
                  dueDate: cardData.dueDate,
                  completed: cardData.completed || false,
                  stacks: cardData.stacks || [],
                  isDeleted: false,
                  isPinned: cardData.isPinned || false
              };
              
              // カードを追加
              setCards(prevCards => [newCard, ...prevCards]);

              // phantom から実際のカードに切り替え
              if (activeModalCardId === currentId) setActiveModalCardId(newId);
              if (activeSideCardId === currentId) setActiveSideCardId(newId);
              
              setPhantomCards(prev => { const n = new Map(prev); n.delete(currentId); return n; });
              
              // 同期メタデータに追加
              setSyncMetadata(prev => ({
                  ...prev,
                  localChanges: [...new Set([...prev.localChanges, newId])]
              }));
          }
      } else {
          const oldCard = cards.find(c => c.id === currentId);
          
          if (oldCard) {
              const hasChanges = 
                  oldCard.title !== cardData.title ||
                  oldCard.body !== cardData.body ||
                  oldCard.type !== cardData.type ||
                  oldCard.dueDate !== cardData.dueDate ||
                  oldCard.completed !== cardData.completed ||
                  oldCard.isPinned !== cardData.isPinned ||
                  JSON.stringify(oldCard.stacks?.sort()) !== JSON.stringify(cardData.stacks?.sort());
              
              if (!hasChanges) {
                  return;
              }
          }
          
          const titleChanged = oldCard && cardData.title && oldCard.title !== cardData.title;

          if (titleChanged && oldCard) {
              const escapedOldTitle = oldCard.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const oldTitleRegex = new RegExp(`\\[\\[${escapedOldTitle}\\]\\]`, 'g');
              const newLink = `[[${cardData.title}]]`;

              if (isDropboxConnected) {
                  renameCardInDropbox(oldCard, cardData.title).catch(err => {
                      console.error('Failed to rename file in Dropbox:', err);
                  });
              }

              setCards(prevCards => prevCards.map(c => {
                  if (c.id === currentId) {
                      return { ...c, ...cardData, updatedAt: Date.now() } as Card;
                  }
                  if (c.body.match(oldTitleRegex)) {
                      return {
                          ...c,
                          body: c.body.replace(oldTitleRegex, newLink),
                          updatedAt: Date.now()
                      };
                  }
                  return c;
              }));
          } else {
              setCards(prevCards => prevCards.map(c => c.id === currentId ? { 
                  ...c, 
                  ...cardData, 
                  updatedAt: Date.now() 
              } as Card : c));
          }
          
          // 変更があった場合のみ localChanges に追加
          setSyncMetadata(prev => ({
              ...prev,
              localChanges: [...new Set([...prev.localChanges, actualSavedId])]
          }));
      }
  };

  // カード分割アシスト用：選択範囲から新規カードを作成する（タイプとスタックは呼び出し側が引き継ぐ）
  const handleCreateLinkedCard = (data: { title: string; body: string; type: CardType; stacks: string[] }) => {
      const newCard: Card = {
          id: generateId(),
          type: data.type,
          title: data.title,
          body: data.body,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          stacks: data.stacks,
          isDeleted: false,
          isPinned: false,
          completed: false
      };
      setCards(prev => [newCard, ...prev]);
      setSyncMetadata(prev => ({
          ...prev,
          localChanges: [...new Set([...prev.localChanges, newCard.id])]
      }));
  };

  // 削除を取り消す（tombstoneを戻して再アップロード対象にする）
  const undoDeleteCards = (ids: string[]) => {
    setCards(prev => prev.map(c => ids.includes(c.id) ? { ...c, isDeleted: false, deletedAt: undefined, updatedAt: Date.now() } : c));
    setSyncMetadata(prev => ({
      ...prev,
      localChanges: [...new Set([...prev.localChanges, ...ids])]
    }));
    setToast(null);
  };

  const handleDeleteCard = (id: string) => {
    setCards(cards.map(c => c.id === id ? { ...c, isDeleted: true, deletedAt: Date.now(), updatedAt: Date.now() } : c));
    setSyncMetadata(prev => ({
      ...prev,
      localChanges: [...new Set([...prev.localChanges, id])]
    }));
    if (activeModalCardId === id) handleCloseModal();
    if (activeSideCardId === id) handleCloseSide();
    showToast('カードを削除しました', '元に戻す', () => undoDeleteCards([id]), 6000);
  };

  const handleCreateHubCard = () => {
    if (selectedCardIds.size === 0) {
      alert('カードを選択してください');
      return;
    }
    
    // 選択されたカードを取得して作成日順にソート
    const selectedCards = cards
      .filter(c => selectedCardIds.has(c.id))
      .sort((a, b) => a.createdAt - b.createdAt); // 古い順
    
    // 本文にリンクをリスト形式で並べる
    const body = selectedCards
      .map(card => `- [[${card.title}]]`)
      .join('\n');
    
    // 新しいカードを作成
    const newCard: Card = {
      id: generateId(),
      type: CardType.Record,
      title: `Hub: ${formatTimestampByPattern(new Date(), dateFormat)}`,
      body: body,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      stacks: ['Hub'],
      isDeleted: false,
      isPinned: false,
      completed: false
    };
    
    setCards(prev => [newCard, ...prev]);
    
    // 同期メタデータに追加
    setSyncMetadata(prev => ({
      ...prev,
      localChanges: [...new Set([...prev.localChanges, newCard.id])]
    }));
    
    // 選択モードを解除して、新しいカードを開く
    setIsSelectionMode(false);
    setSelectedCardIds(new Set());
    
    setTimeout(() => {
      setActiveModalCardId(newCard.id);
    }, 100);
  };

  const handleToggleSelection = () => { setIsSelectionMode(!isSelectionMode); setSelectedCardIds(new Set()); setShowBatchDeleteConfirm(false); setShowBatchTagModal(false); };

  const handleScrollToTop = () => { mainScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); };
  const handleSelectCard = (id: string) => { const newSelection = new Set(selectedCardIds); if (newSelection.has(id)) newSelection.delete(id); else newSelection.add(id); setSelectedCardIds(newSelection); };
  const handleClickDeleteSelected = () => { if (selectedCardIds.size === 0) return; setShowBatchDeleteConfirm(true); };
  const confirmBatchDelete = () => { const deletedIds: string[] = Array.from(selectedCardIds); setCards(cards.map(c => selectedCardIds.has(c.id) ? { ...c, isDeleted: true, deletedAt: Date.now(), updatedAt: Date.now() } : c)); if (deletedIds.length > 0) { setSyncMetadata(prev => ({ ...prev, localChanges: [...new Set([...prev.localChanges, ...deletedIds])] })); } setSelectedCardIds(new Set()); setIsSelectionMode(false); setShowBatchDeleteConfirm(false); showToast(`${deletedIds.length}枚のカードを削除しました`, '元に戻す', () => undoDeleteCards(deletedIds), 6000); };
  const handleBatchAddTag = () => { if (!batchTagInput.trim()) return; const tagToAdd = batchTagInput.trim(); const changedIds: string[] = []; setCards(cards.map(c => { if (selectedCardIds.has(c.id)) { const currentStacks = c.stacks || []; if (!currentStacks.includes(tagToAdd)) { changedIds.push(c.id); return { ...c, stacks: [...currentStacks, tagToAdd], updatedAt: Date.now() }; } } return c; })); if (changedIds.length > 0) { setSyncMetadata(prev => ({ ...prev, localChanges: [...new Set([...prev.localChanges, ...changedIds])] })); } setBatchTagInput(''); };
  const handleBatchRemoveTag = (tag: string) => { const changedIds: string[] = []; setCards(cards.map(c => { if (selectedCardIds.has(c.id)) { const currentStacks = c.stacks || []; if (currentStacks.includes(tag)) { changedIds.push(c.id); return { ...c, stacks: currentStacks.filter(s => s !== tag), updatedAt: Date.now() }; } } return c; })); if (changedIds.length > 0) { setSyncMetadata(prev => ({ ...prev, localChanges: [...new Set([...prev.localChanges, ...changedIds])] })); } };

  const handleRenameStack = (oldName: string) => {
    const newName = renameStackInput.trim();
    setRenamingStack(null);
    if (!newName || newName === oldName) return;
    const affectedIds = cards.filter(c => !c.isDeleted && c.stacks?.includes(oldName)).map(c => c.id);
    if (affectedIds.length === 0) return;
    setCards(cards.map(c => {
      if (!c.stacks?.includes(oldName)) return c;
      return { ...c, stacks: Array.from(new Set(c.stacks.map(s => s === oldName ? newName : s))), updatedAt: Date.now() };
    }));
    // 同期メタデータに変更を記録（既存タグ名へのリネームは統合として扱う）
    setSyncMetadata(prev => ({
      ...prev,
      localChanges: [...new Set([...prev.localChanges, ...affectedIds])]
    }));
    if (activeStack === oldName) setActiveStack(newName);
  };

  const toggleGTDComplete = (id: string) => { 
    setCards(cards.map(c => c.id === id ? { ...c, completed: !c.completed, updatedAt: Date.now() } : c));
    
    // 同期メタデータに変更を記録
    setSyncMetadata(prev => ({
      ...prev,
      localChanges: [...new Set([...prev.localChanges, id])]
    }));
  };

  const togglePin = (id: string) => { 
    setCards(cards.map(c => { 
      if (c.id === id) { 
        const newPinnedState = c.isPinned ? false : Date.now(); 
        return { ...c, isPinned: newPinnedState, updatedAt: Date.now() }; 
      } 
      return c; 
    }));
    
    // 同期メタデータに変更を記録
    setSyncMetadata(prev => ({
      ...prev,
      localChanges: [...new Set([...prev.localChanges, id])]
    }));
  };

  const handleRandomCard = () => { if (filteredCards.length === 0) return; const randomIndex = Math.floor(Math.random() * filteredCards.length); const card = filteredCards[randomIndex]; const el = document.getElementById(`card-${card.id}`); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.style.transition = 'transform 0.2s, box-shadow 0.2s'; el.style.transform = 'scale(1.02)'; el.style.boxShadow = '0 0 0 4px rgba(6, 182, 212, 0.5)'; setTimeout(() => { el.style.transform = ''; el.style.boxShadow = ''; }, 1000); } };
    
  const handleHome = () => { 
    const isAlreadyHome = viewMode === 'All' && !searchQuery && !activeStack && !activeType;
    
    if (isAlreadyHome) {
      // すでにDock画面にいる場合は最上部にスクロール
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } else {
      // Dock画面に戻る
      setSearchQuery(''); 
      setViewMode('All'); 
      setActiveStack(null); 
      setActiveType(null);
    }
  };

  const handleExportOPML = () => { 
      let exportCards = filteredCards; if (isSelectionMode && selectedCardIds.size > 0) { exportCards = cards.filter(c => !c.isDeleted && selectedCardIds.has(c.id)); }
      if (exportCards.length === 0) { alert('出力するカードがありません。'); return; }
      const grouped: Record<string, Card[]> = {}; exportCards.forEach(card => { const stacks = card.stacks && card.stacks.length > 0 ? card.stacks : ['Unstacked']; stacks.forEach(s => { if (!grouped[s]) grouped[s] = []; grouped[s].push(card); }); });
      let opmlBody = ''; const escapeXml = (unsafe: string) => { return unsafe.replace(/[<>&'"]/g, (c) => { switch (c) { case '<': return '&lt;'; case '>': return '&gt;'; case '&': return '&amp;'; case '\'': return '&apos;'; case '"': return '&quot;'; default: return c; } }); };
      Object.entries(grouped).forEach(([stackName, stackCards]) => { opmlBody += `<outline text="${escapeXml(stackName)}">\n`; stackCards.forEach(card => { const dateStr = formatTimestampByPattern(new Date(card.createdAt), dateFormat); opmlBody += `  <outline text="${escapeXml(card.title)}" _note="${escapeXml(dateStr)}">\n`; const lines = card.body.split('\n'); lines.forEach(line => { if (line.trim()) { opmlBody += `    <outline text="${escapeXml(line)}" />\n`; } }); opmlBody += `  </outline>\n`; }); opmlBody += `</outline>\n`; });
      const opml = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n<head>\n    <title>d-PoIC Export</title>\n</head>\n<body>\n${opmlBody}</body>\n</opml>`;
      navigator.clipboard.writeText(opml).then(() => { alert(isSelectionMode ? `${exportCards.length}枚のカードをOPMLとしてコピーしました！` : 'OPMLをコピーしました！'); }).catch(err => { console.error('Copy failed', err); alert('コピーに失敗しました'); });
  };
  const handleSelectAll = () => { const allIds = filteredCards.map(c => c.id); const allSelected = allIds.every(id => selectedCardIds.has(id)); if (allSelected) { const newSelection = new Set(selectedCardIds); allIds.forEach(id => newSelection.delete(id)); setSelectedCardIds(newSelection); } else { const newSelection = new Set(selectedCardIds); allIds.forEach(id => newSelection.add(id)); setSelectedCardIds(newSelection); } };

  const sidePanelOpen = !!activeSideCardId;
  const handleViewChange = (mode: ViewMode, value: string | null = null) => { setViewMode(mode); if (mode === 'Stack') { setActiveStack(value); setActiveType(null); } else if (mode === 'Type') { setActiveType(value as CardType); setActiveStack(null); } else { setActiveStack(null); setActiveType(null); } if (window.innerWidth < 768) setIsSidebarOpen(false); };
  
  const gridClasses = (isDesktopSidebarOpen && sidePanelOpen)
    ? "grid grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-4"
    : (isDesktopSidebarOpen && !sidePanelOpen) 
      ? "grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 sm:gap-4"
      : sidePanelOpen
        ? "grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-4" 
        : "grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-4";

  if (isLoading) {
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-stone-800 mx-auto mb-4"></div>
          <p className="text-stone-600 font-medium">読み込み中...</p>
        </div>
      </div>
    );
  }

return (
    <div className="h-screen flex font-sans text-ink overflow-hidden">
      
      {isSidebarOpen && <div className="fixed inset-0 bg-black/20 z-40 md:hidden backdrop-blur-sm" onClick={() => setIsSidebarOpen(false)} />}
      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} dateFormat={dateFormat} onDateFormatChange={handleDateFormatChange} cardCount={stats.total} onDeleteAllCards={handleDeleteAllCards} onExportCards={handleExportCards} onResetLocalData={handleResetLocalData} isDropboxConnected={isDropboxConnected} pendingChanges={syncMetadata.localChanges.length} />
      {showBatchTagModal && (<div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-stone-900/20 backdrop-blur-[1px]"><div className="bg-white p-6 rounded-lg shadow-xl max-w-sm w-full border border-stone-200 animate-in zoom-in-95 duration-200"><h3 className="text-lg font-bold text-stone-800 mb-4 flex items-center gap-2"><Tag size={20} />タグの管理</h3><div className="mb-4"><label className="text-xs font-bold text-stone-400 uppercase block mb-1">タグを追加</label><div className="flex gap-2"><input type="text" className="flex-1 border border-stone-300 rounded px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200" placeholder="タグ名を入力" value={batchTagInput} onChange={(e) => setBatchTagInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleBatchAddTag()} /><button onClick={handleBatchAddTag} className="bg-stone-800 text-white px-3 py-1.5 rounded text-sm hover:bg-stone-900 transition-colors">追加</button></div></div><div className="mb-6"><label className="text-xs font-bold text-stone-400 uppercase block mb-2">現在のタグ (クリックして削除)</label><div className="flex flex-wrap gap-2">{commonStacks.map(stack => (<button key={stack} onClick={() => handleBatchRemoveTag(stack)} className="bg-stone-100 text-stone-600 px-2 py-1 rounded text-sm hover:bg-red-100 hover:text-red-600 hover:line-through transition-colors">{stack}</button>))} {commonStacks.length === 0 && <span className="text-sm text-stone-400 italic">タグなし</span>}</div></div><div className="flex justify-end"><button onClick={() => setShowBatchTagModal(false)} className="px-4 py-2 rounded-md bg-stone-100 text-stone-600 hover:bg-stone-200 font-medium transition-colors">閉じる</button></div></div></div>)}
      {showBatchDeleteConfirm && (<div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-stone-900/20 backdrop-blur-[1px]"><div className="bg-white p-6 rounded-lg shadow-xl max-w-sm w-full border border-stone-200 animate-in zoom-in-95 duration-200"><div className="flex flex-col items-center text-center gap-3 mb-6"><div className="bg-red-100 p-3 rounded-full text-red-600"><AlertTriangle size={32} /></div><h3 className="text-lg font-bold text-stone-800">カードを削除しますか？</h3><p className="text-sm text-stone-500">{selectedCardIds.size}枚のカードを削除します。削除直後は「元に戻す」で取り消せます。</p></div><div className="flex gap-3"><button onClick={() => setShowBatchDeleteConfirm(false)} className="flex-1 px-4 py-2 rounded-md bg-stone-100 text-stone-600 hover:bg-stone-200 font-medium transition-colors">キャンセル</button><button onClick={confirmBatchDelete} className="flex-1 px-4 py-2 rounded-md bg-red-600 text-white hover:bg-red-700 font-bold transition-colors shadow-sm">削除する</button></div></div></div>)}
      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 z-[120] flex items-center gap-3 bg-stone-800 text-white text-sm pl-4 pr-2 py-2 rounded-full shadow-xl animate-in fade-in slide-in-from-bottom-2 duration-200" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 96px)' }} role="status">
          <span className="whitespace-nowrap">{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button onClick={toast.onAction} className="font-bold text-amber-300 hover:text-amber-200 px-2 py-1 rounded-full transition-colors whitespace-nowrap">{toast.actionLabel}</button>
          )}
        </div>
      )}

      {/* モーダルオーバーレイ - サイドバー+メイン画面（右側カード除く）全体をカバー (z-index 50) */}
      {activeModalCard && (
          <div 
              data-modal-overlay="true"
              className="fixed top-0 bottom-0 left-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-stone-900/20 backdrop-blur-[1px] animate-in fade-in duration-200"
              onMouseDown={(e) => {
                // 押下が背景から始まった場合だけ、背景クリックで閉じる対象にする
                modalBackdropMouseDownRef.current = (e.target === e.currentTarget);
              }}
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  // カード内で押し始めたドラッグ（テキスト選択など）は、カード外で離しても閉じない
                  if (!modalBackdropMouseDownRef.current) return;
                  // テキスト選択中は閉じない
                  const sel = window.getSelection();
                  if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
                  modalEditorRef.current?.triggerClose() ?? handleCloseModal();
                }
              }}
              style={{
                  right: activeSideCard ? '500px' : '0'
              }}
          >
              <div className="relative w-full max-w-2xl">
                  {canModalNav && (
                      <>
                          <button
                              onClick={() => navigateCard('prev')}
                              disabled={!hasModalPrev}
                              title="前のカード (k / ←)"
                              aria-label="前のカード"
                              className={`absolute top-1/2 -translate-y-1/2 -left-20 z-10 w-11 h-11 rounded-full bg-white border border-stone-300 shadow-md items-center justify-center text-stone-600 hover:bg-stone-100 hover:text-stone-900 transition-colors disabled:opacity-40 disabled:cursor-default disabled:hover:bg-white disabled:hover:text-stone-600 ${activeSideCard ? 'hidden 2xl:flex' : 'hidden lg:flex'}`}
                          >
                              <ChevronLeft size={22} />
                          </button>
                          <button
                              onClick={() => navigateCard('next')}
                              disabled={!hasModalNext}
                              title="次のカード (j / →)"
                              aria-label="次のカード"
                              className={`absolute top-1/2 -translate-y-1/2 -right-20 z-10 w-11 h-11 rounded-full bg-white border border-stone-300 shadow-md items-center justify-center text-stone-600 hover:bg-stone-100 hover:text-stone-900 transition-colors disabled:opacity-40 disabled:cursor-default disabled:hover:bg-white disabled:hover:text-stone-600 ${activeSideCard ? 'hidden 2xl:flex' : 'hidden lg:flex'}`}
                          >
                              <ChevronRight size={22} />
                          </button>
                      </>
                  )}
              <div className="w-full h-auto max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl bg-paper pointer-events-auto">
                  <Editor 
                    ref={modalEditorRef}
                    initialCard={activeModalCard}
                    allTitles={allTitles}
                    allCards={cards}
                    availableStacks={allStacks.map(s => s.name)}
                    dateFormat={dateFormat}
                    onSave={(data, close) => {
                        handleSaveCard(data);
                        if (close) handleCloseModal();
                    }}
                    onCancel={handleCloseModal}
                    onDelete={() => handleDeleteCard(activeModalCard.id)}
                    onNavigate={(term, e) => handleLinkClick(term, e)}
                    backlinks={modalBacklinks}
                    navTrail={resolveNavTrail(modalNavTrail)}
                    onTrailJump={(id) => handleTrailJump('modal', id)}
                    onCreateLinkedCard={handleCreateLinkedCard}
                    onMoveToSide={() => handleMoveToSide(activeModalCard.id)}
                    onRequestClose={handleCloseModal}
                    onSwipeNavigate={(direction) => navigateCard(direction)}
                />
              </div>
              </div>
          </div>
      )}

      <aside className={`fixed top-0 bottom-0 left-0 w-60 bg-paper-dark border-r border-stone-300 flex flex-col z-40 shadow-2xl md:shadow-none ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'} md:relative md:translate-x-0 ${isDesktopSidebarOpen ? 'md:w-60' : 'md:w-0 md:border-r-0 md:overflow-hidden'} ${activeModalCard ? 'blur-sm pointer-events-none select-none' : ''}`}>
        <div className="w-60 flex flex-col h-full">
            <div className="p-6 border-b border-stone-200/50 flex justify-between items-center"><div><h1 className="font-serif font-bold text-2xl tracking-tighter text-stone-800">d-PoIC</h1><p className="text-xs text-stone-400 mt-1 uppercase tracking-widest">Pile of Index Cards</p></div><button className="md:hidden text-stone-500" onClick={() => setIsSidebarOpen(false)}><X size={20} /></button></div>
            <nav className="flex-1 overflow-y-auto p-4 space-y-6">
                <div className="space-y-1"><button onClick={() => handleViewChange('All')} className={`w-full text-left px-3 py-2 rounded-md flex items-center gap-3 text-sm font-medium transition-colors ${viewMode === 'All' ? 'bg-white shadow-sm text-stone-900 border border-stone-100' : 'text-stone-500 hover:text-stone-900'}`}><Library size={18} /> すべてのカード<span className="ml-auto text-xs text-stone-400">{stats.total}</span></button><button onClick={() => handleViewChange('GTD')} className={`w-full text-left px-3 py-2 rounded-md flex items-center gap-3 text-sm font-medium transition-colors ${viewMode === 'GTD' ? 'bg-white shadow-sm text-green-700 border border-green-100' : 'text-stone-500 hover:text-green-700'}`}><CheckSquare size={18} /> GTD タスク<span className="ml-auto text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded-full">{stats.gtdActive}</span></button></div>
                <div className="pt-4 border-t border-stone-200/50"><div className="grid grid-cols-2 gap-2 px-2"><button onClick={() => handleViewChange('Type', CardType.Record)} className={`p-2 rounded text-center border transition-all ${activeType === CardType.Record ? 'bg-blue-100 border-blue-300 shadow-inner' : 'bg-blue-50 border-blue-100 hover:bg-blue-100'}`}><div className="text-xl font-bold text-blue-600">{stats.record}</div><div className="text-[10px] uppercase text-blue-400">RECORD</div></button><button onClick={() => handleViewChange('Type', CardType.Discovery)} className={`p-2 rounded text-center border transition-all ${activeType === CardType.Discovery ? 'bg-red-100 border-red-300 shadow-inner' : 'bg-red-50 border-red-100 hover:bg-red-100'}`}><div className="text-xl font-bold text-red-600">{stats.discovery}</div><div className="text-[10px] uppercase text-red-400">DISCOVERY</div></button><button onClick={() => handleViewChange('Type', CardType.GTD)} className={`p-2 rounded text-center border transition-all ${activeType === CardType.GTD ? 'bg-green-100 border-green-300 shadow-inner' : 'bg-green-50 border-green-100 hover:bg-green-100'}`}><div className="text-xl font-bold text-green-600">{stats.gtdTotal}</div><div className="text-[10px] uppercase text-green-400">GTD</div></button><button onClick={() => handleViewChange('Type', CardType.Reference)} className={`p-2 rounded text-center border transition-all ${activeType === CardType.Reference ? 'bg-yellow-100 border-yellow-300 shadow-inner' : 'bg-yellow-50 border-yellow-100 hover:bg-yellow-100'}`}><div className="text-xl font-bold text-yellow-600">{stats.reference}</div><div className="text-[10px] uppercase text-yellow-400">REF</div></button></div></div>
                <div className="pt-2 border-t border-stone-200/50"><h3 className="px-3 text-xs font-bold text-stone-400 uppercase tracking-wider mb-2 flex items-center gap-2 mt-4"><Tag size={12} /> タグ</h3><div className="space-y-1">{allStacks.map(stack => (
                      renamingStack === stack.name ? (
                        <div key={stack.name} className="flex items-center gap-1 px-2 py-1">
                          <input
                            autoFocus
                            value={renameStackInput}
                            onChange={(e) => setRenameStackInput(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleRenameStack(stack.name); if (e.key === 'Escape') setRenamingStack(null); }}
                            className="flex-1 min-w-0 bg-white border border-stone-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200"
                          />
                          <button onClick={() => handleRenameStack(stack.name)} className="shrink-0 p-1 text-green-600 hover:text-green-700" title="保存"><Check size={16} /></button>
                          <button onClick={() => setRenamingStack(null)} className="shrink-0 p-1 text-stone-400 hover:text-stone-600" title="キャンセル"><X size={16} /></button>
                        </div>
                      ) : (
                        <div key={stack.name} className={`group flex items-center rounded-md ${activeStack === stack.name ? 'bg-stone-200' : ''}`}>
                          <button onClick={() => handleViewChange('Stack', stack.name)} className={`flex-1 min-w-0 text-left px-3 py-1.5 text-sm transition-colors ${activeStack === stack.name ? 'text-stone-900 font-medium' : 'text-stone-500 hover:text-stone-800'}`}>
                            <span className="truncate block">{stack.name}</span>
                          </button>
                          <div className="shrink-0 mr-1 flex items-center gap-1 md:grid md:gap-0">
                            <span className="text-xs bg-stone-200/50 px-1.5 py-0.5 rounded-full text-stone-400 shrink-0 transition-opacity md:col-start-1 md:row-start-1 md:justify-self-end md:group-hover:opacity-0">{stack.count}</span>
                            <button onClick={() => { setRenamingStack(stack.name); setRenameStackInput(stack.name); }} className="shrink-0 p-1.5 text-stone-400 hover:text-stone-700 transition-opacity md:col-start-1 md:row-start-1 md:justify-self-end md:opacity-0 md:group-hover:opacity-100" title="タグ名を変更"><Pencil size={14} /></button>
                          </div>
                        </div>
                      )
                    ))}{allStacks.length === 0 && <p className="px-3 text-xs text-stone-300 italic">No tags yet</p>}</div></div>
                <div className="pt-2 border-t border-stone-200/50"><h3 className="px-3 text-xs font-bold text-stone-400 uppercase tracking-wider mb-2 flex items-center gap-2 mt-4"><Cloud size={12} /> Sync</h3>{isDropboxConnected ? (<div className="px-3 space-y-2"><button onClick={handleDisconnectDropbox} className="w-full bg-blue-100 text-blue-700 text-xs py-2 rounded-md font-bold hover:bg-blue-200 transition-colors flex items-center justify-center gap-2"><Cloud size={14} />{isSyncing ? '同期中...' : 'Dropbox 接続済み'}</button><button onClick={(e) => handleManualSync(e.shiftKey)} disabled={isSyncing}  className="w-full bg-stone-200 text-stone-600 text-xs py-2 rounded-md font-bold hover:bg-stone-300 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"><RefreshCw size={14} className={isSyncing ? "animate-spin" : ""} />今すぐ同期</button><p className="text-[11px] text-stone-400 text-center pt-0.5">{syncMetadata.localChanges.length > 0 ? `未送信の変更 ${syncMetadata.localChanges.length} 件` : '未送信の変更はありません'}</p>{syncError && <p className="text-[11px] text-red-600 text-center">{syncError}</p>}{syncMetadata.lastSyncTime > 0 && <p className="text-[11px] text-stone-400 text-center">最終同期 {new Date(syncMetadata.lastSyncTime).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}</p>}</div>) : (<div className="px-3"><button onClick={handleConnectDropbox} className="w-full bg-stone-200 text-stone-600 text-xs py-2 rounded-md font-bold hover:bg-stone-300 transition-colors flex items-center justify-center gap-2"><Cloud size={14} />Dropbox に接続</button></div>)}</div>
                <div className="pt-4 border-t border-stone-200/50"><button onClick={() => setIsSettingsOpen(true)} className="w-full text-left px-3 py-2 rounded-md flex items-center gap-3 text-sm font-medium text-stone-500 hover:text-stone-900 transition-colors"><Settings size={18} />設定</button></div>
            </nav>
        </div>
      </aside>

      <div className="flex-1 flex overflow-hidden relative">
          {/* 左側のメイン領域 */}
          <div className={`flex flex-col overflow-hidden transition-all duration-200 ${activeSideCard ? 'flex-1' : 'w-full'} relative`}>
              {/* ヘッダー - 左側領域専用 */}
              <header className={`flex-shrink-0 bg-stone-200/95 backdrop-blur-md px-4 sm:px-6 h-[78px] md:h-[70px] pt-[26px] pb-3 md:pt-4 md:pb-4 flex items-center justify-between shadow-sm z-10 border-b border-stone-300/30 ${activeModalCard ? 'blur-sm pointer-events-none select-none' : ''}`}>
                  {isSelectionMode ? (
                      // 複数選択モード時のヘッダー
                      <>
                          <div className="flex items-center gap-2 flex-shrink-0">
                              <button 
                                  onClick={toggleSidebar} 
                                  className="text-stone-600 hover:bg-stone-300 p-2 rounded-md transition-colors"
                              >
                                  <Menu size={20} />
                              </button>
                              
                              <span className="text-sm text-stone-600 font-medium ml-2">
                                  {selectedCardIds.size}件
                              </span>
                          </div>
                          
                          <div className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
                              <button 
                                  onClick={handleToggleSelection} 
                                  className="text-stone-600 hover:bg-stone-300 px-3 py-2 rounded-md transition-colors flex items-center gap-1"
                              >
                                  <X size={18} />
                                  <span className="text-sm font-medium hidden sm:inline">キャンセル</span>
                              </button>
                            
                              <button 
                                  onClick={handleSelectAll} 
                                  title="全選択" 
                                  className={`p-2 rounded-full transition-colors ${filteredCards.length > 0 && filteredCards.every(c => selectedCardIds.has(c.id)) ? 'bg-blue-100 text-blue-600' : 'text-stone-500 hover:text-stone-800 hover:bg-stone-300/50'}`}
                              >
                                  <CheckCheck size={20} />
                              </button>
                              
                              {selectedCardIds.size > 0 && (
                                  <>
                                      <button 
                                          onClick={() => setShowBatchTagModal(true)} 
                                          title="タグ管理" 
                                          className="bg-stone-700 hover:bg-stone-800 text-white p-2 rounded-full transition-colors"
                                      >
                                          <Tag size={20} />
                                      </button>

                                      <button 
                                        onClick={handleCreateHubCard} 
                                        title="Hubカードを作成" 
                                        className="bg-purple-600 hover:bg-purple-700 text-white p-2 rounded-full transition-colors"
                                      >
                                        <Layers size={20} />
                                      </button>
                                      
                                      <button 
                                          onClick={handleExportOPML} 
                                          title="OPML出力" 
                                          className="bg-stone-700 hover:bg-stone-800 text-white p-2 rounded-full transition-colors"
                                      >
                                          <Copy size={20} />
                                      </button>
                                      
                                      <button 
                                          onClick={handleClickDeleteSelected} 
                                          title={`${selectedCardIds.size}件削除`}
                                          className="bg-red-600 hover:bg-red-700 text-white p-2 rounded-full transition-colors"
                                      >
                                          <Trash2 size={20} />
                                      </button>
                                  </>
                              )}
                          </div>
                      </>
                  ) : (
                      // 通常モード時のヘッダー（既存のコード）
                      <>
                          <div className="flex items-center gap-3 flex-1">
                              <button 
                                  onClick={toggleSidebar} 
                                  className="text-stone-600 hover:bg-stone-300 p-2 rounded-md transition-colors"
                              >
                                  <Menu size={20} />
                              </button>
                              
                              <button 
                                  onClick={handleHome} 
                                  title="すべて表示" 
                                  className="text-stone-500 hover:text-stone-800 hover:bg-stone-300/50 p-2 rounded-full transition-colors"
                              >
                                  <Home size={20} />
                              </button>
                              
                              {isDropboxConnected && (
                                  <button
                                      onClick={(e) => handleManualSync(e.shiftKey)}
                                      disabled={isSyncing}
                                      title={isSyncing ? '同期中...' : syncError ? `${syncError}（クリックで再試行）` : syncMetadata.localChanges.length > 0 ? `未送信の変更 ${syncMetadata.localChanges.length} 件（クリックで同期）` : '今すぐ同期 (Shift+クリックでフル同期)'}
                                      className="relative text-stone-500 hover:text-stone-800 hover:bg-stone-300/50 p-2 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                  >
                                      <RefreshCw size={20} className={isSyncing ? "animate-spin" : ""} />
                                      {(syncError || syncMetadata.localChanges.length > 0) && (
                                          <span className={`absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-0.5 rounded-full text-[10px] font-bold text-white flex items-center justify-center ${syncError ? 'bg-red-500' : 'bg-blue-500'}`}>
                                              {syncError ? '!' : syncMetadata.localChanges.length > 9 ? '9+' : syncMetadata.localChanges.length}
                                          </span>
                                      )}
                                  </button>
                              )}
                              
                              <div className="relative flex-1 max-w-md">
                                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" size={16} />
                                  <input 
                                      type="text" 
                                      placeholder="検索..." 
                                      className="w-full pl-9 pr-4 py-2 bg-white border border-stone-300/50 rounded-full text-sm focus:ring-2 focus:ring-stone-400 focus:border-stone-400 transition-all outline-none shadow-sm" 
                                      value={searchQuery} 
                                      onChange={(e) => setSearchQuery(e.target.value)} 
                                  />
                                  {searchQuery && (
                                      <button 
                                          onClick={() => setSearchQuery('')} 
                                          className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 text-xs"
                                      >
                                          クリア
                                      </button>
                                  )}
                              </div>                              
                          </div>
                          
                          <div className="ml-4 flex items-center gap-2">
                              <button 
                                  onClick={handleRandomCard} 
                                  title="ランダムにカードを表示" 
                                  className="text-stone-500 hover:text-stone-800 hover:bg-stone-300/50 p-2 rounded-full transition-colors"
                              >
                                  <Dices size={20} />
                              </button>
                              
                              <button 
                                  onClick={handleToggleSelection} 
                                  title="複数選択" 
                                  className="text-stone-500 hover:text-stone-800 hover:bg-stone-300/50 p-2 rounded-full transition-colors"
                              >
                                  <SelectIcon size={20} />
                              </button>
                          </div>
                      </>
                  )}
              </header>
              
              {/* メインスクロールエリア */}
              <div 
                  ref={mainScrollRef}
                  className={`flex-1 overflow-y-scroll ${activeModalCard ? 'blur-sm pointer-events-none select-none' : ''}`}
                  style={{ 
                      WebkitOverflowScrolling: 'touch'
                  }}
              >
                  <div className="px-2 sm:px-6 w-full max-w-[1920px] mx-auto pb-28 md:pb-20 pt-4">
                      <div className="mb-4 flex items-center justify-between pl-2 border-l-4 border-stone-400">
                          <h2 className="text-xl font-serif font-bold text-stone-700 ml-3">{viewMode === 'All' && (searchQuery ? `検索: "${searchQuery}"` : 'Dock')}{viewMode === 'Stack' && `タグ: ${activeStack}`}{viewMode === 'Type' && `分類: ${activeType}`}{viewMode === 'GTD' && 'アクション'}</h2>
                          <div className="flex items-center gap-2">
                              {/* 並び順ドロップダウン（GTDモード以外） */}
                              {viewMode !== 'GTD' && (
                                  <select
                                      value={sortOrder}
                                      onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                                      className="text-xs font-mono text-stone-600 bg-stone-300/30 hover:bg-stone-300/60 px-2 py-1 rounded border-none focus:outline-none focus:ring-2 focus:ring-stone-400 transition-colors cursor-pointer"
                                      title="並び順を選択"
                                  >
                                      <option value="created-desc">作成↓</option>
                                      <option value="created-asc">作成↑</option>
                                      <option value="updated-desc">更新↓</option>
                                      <option value="updated-asc">更新↑</option>
                                  </select>
                              )}
                              
                              {/* GTDモード用の並び順表示 */}
                              {viewMode === 'GTD' && (
                                  <span className="text-xs font-mono text-stone-500 bg-stone-300/30 px-2 py-1 rounded flex items-center gap-1">
                                      <Filter size={12} />
                                      <span className="hidden sm:inline">期限順</span>
                                  </span>
                              )}
                              
                              <button onClick={handleExportOPML} title="OPMLをコピー" className="flex items-center gap-1 text-xs font-mono text-stone-500 hover:text-stone-800 bg-stone-300/30 hover:bg-stone-300/60 px-2 py-1 rounded transition-colors">
                                  <Copy size={12} />
                                  <span className="hidden sm:inline">OPML</span>
                              </button>
                              <span className="text-xs font-mono text-stone-500 bg-stone-300/50 px-2 py-1 rounded">{filteredCards.length}枚</span>
                          </div>
                    </div>

                      <div className={viewMode === 'GTD' ? '' : gridClasses}>
                          {pinnedCards.length > 0 && (<><div className="col-span-full flex items-center gap-2 mb-2"><Pin size={16} className="text-stone-400" /><span className="text-xs font-bold text-stone-400 uppercase tracking-wider">Pinned</span><div className="h-px flex-1 bg-stone-300/50"></div></div>{pinnedCards.map(card => (<CardItem key={card.id} domId={`card-${card.id}`} card={card} dateFormat={dateFormat} sortOrder={sortOrder} onClick={openEditCardEditor} onLinkClick={handleLinkClick} onToggleComplete={toggleGTDComplete} onStackClick={(s) => handleViewChange('Stack', s)} onTogglePin={togglePin} isSelectionMode={isSelectionMode} isSelected={selectedCardIds.has(card.id)} onSelect={handleSelectCard} />))}<div className="col-span-full h-4"></div></>)}

                          {viewMode === 'GTD' && gtdGroups ? (
                              <div className="col-span-full space-y-6">{(Object.entries(gtdGroups) as [string, Card[]][]).map(([groupName, groupCards]) => (groupCards.length > 0 && (<div key={groupName}><h3 className={`text-xs font-bold uppercase tracking-wider mb-2 pl-2 border-l-2 ${groupName === '期限切れ' ? 'border-red-500 text-red-500' : groupName === '今日' ? 'border-green-500 text-green-600' : 'border-stone-400 text-stone-500'}`}>{groupName}</h3><div className={gridClasses + " items-start"}> {groupCards.map((card) => (<CardItem key={card.id} domId={`card-${card.id}`} card={card} dateFormat={dateFormat} sortOrder={sortOrder} onClick={openEditCardEditor} onLinkClick={handleLinkClick} onToggleComplete={toggleGTDComplete} onStackClick={(s) => handleViewChange('Stack', s)} onTogglePin={togglePin} isSelectionMode={isSelectionMode} isSelected={selectedCardIds.has(card.id)} onSelect={handleSelectCard} />))}</div></div>)))}</div>
                          ) : (
                              <>
                                  {unpinnedCards.map((card, index) => {
                                      const prevCard = unpinnedCards[index - 1];
                                      const currentTimestamp = sortOrder.startsWith('updated') ? card.updatedAt : card.createdAt;
                                      const prevTimestamp = prevCard ? (sortOrder.startsWith('updated') ? prevCard.updatedAt : prevCard.createdAt) : null;
                                      const currentMonth = new Date(currentTimestamp).toLocaleDateString('ja-JP', { year: 'numeric', month: '2-digit' });
                                      const prevMonth = prevTimestamp ? new Date(prevTimestamp).toLocaleDateString('ja-JP', { year: 'numeric', month: '2-digit' }) : null;
                                      const showDivider = index > 0 && currentMonth !== prevMonth;
                                      return (<React.Fragment key={card.id}>{showDivider && (<div className="col-span-full flex items-center gap-2 my-4 px-2 opacity-60"><div className="h-px flex-1 bg-stone-300"></div><span className="text-xs font-mono font-bold text-stone-500">{currentMonth}</span><div className="h-px flex-1 bg-stone-300"></div></div>)}<CardItem domId={`card-${card.id}`} card={card} dateFormat={dateFormat} sortOrder={sortOrder} onClick={openEditCardEditor} onLinkClick={handleLinkClick} onToggleComplete={toggleGTDComplete} onStackClick={(s) => handleViewChange('Stack', s)} onTogglePin={togglePin} isSelectionMode={isSelectionMode} isSelected={selectedCardIds.has(card.id)} onSelect={handleSelectCard} /></React.Fragment>);
                                  })}
                                  {unpinnedCards.length === 0 && (<div className="col-span-full text-center py-20 opacity-50"><Library size={48} className="mx-auto mb-4 text-stone-400" /><p className="text-stone-500 font-serif italic">カードが見つかりません。</p></div>)}
                              </>
                          )}
                      </div>
                  </div>
                  
                  {!isSelectionMode && !activeModalCardId && (<button onClick={openNewCardEditor} className="fixed bottom-6 right-6 z-40 bg-stone-800 hover:bg-stone-900 text-white p-4 rounded-full shadow-xl hover:shadow-2xl transition-all hover:scale-105 active:scale-95 hidden md:flex items-center justify-center" style={{ right: activeSideCard ? 'calc(500px + 1.5rem)' : '1.5rem' }}><Plus size={24} /></button>)}

                  {/* スマホ用ボトムメニューバー（画面上部に届きにくい操作を下部に集約）
                      iOSのホームバーと被らないよう、画面端から浮かせた丸いピル型・アイコンのみ。
                      複数選択モードでは選択用ボタンに切り替わる */}
                  {!activeModalCardId && (
                      <nav className="md:hidden fixed inset-x-4 z-30 rounded-full bg-paper/85 backdrop-blur-xl border border-stone-300/60 shadow-[0_10px_30px_rgba(28,25,23,0.25)]" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 18px)' }}>
                          {isSelectionMode ? (
                              <div className="grid grid-cols-5 px-1.5 py-2">
                                  <button onClick={handleToggleSelection} className="flex items-center justify-center h-12 rounded-full text-stone-600 active:bg-stone-400/20 transition-colors" aria-label="選択をキャンセル">
                                      <X size={22} />
                                  </button>
                                  <button onClick={handleSelectAll} className={`flex items-center justify-center h-12 rounded-full transition-colors active:bg-stone-400/20 ${filteredCards.length > 0 && filteredCards.every(c => selectedCardIds.has(c.id)) ? 'bg-blue-100 text-blue-600' : 'text-stone-600'}`} aria-label="全選択">
                                      <CheckCheck size={22} />
                                  </button>
                                  <div className="flex items-center justify-center h-12 text-sm font-bold text-stone-700">
                                      {selectedCardIds.size}件
                                  </div>
                                  <button onClick={() => setShowBatchTagModal(true)} disabled={selectedCardIds.size === 0} className="flex items-center justify-center h-12 rounded-full text-stone-600 active:bg-stone-400/20 transition-colors disabled:opacity-40" aria-label="タグ管理">
                                      <Tag size={22} />
                                  </button>
                                  <button onClick={handleClickDeleteSelected} disabled={selectedCardIds.size === 0} className="flex items-center justify-center h-12 rounded-full text-red-600 active:bg-red-100 transition-colors disabled:opacity-40" aria-label="選択したカードを削除">
                                      <Trash2 size={22} />
                                  </button>
                              </div>
                          ) : (
                              <div className="relative grid grid-cols-5 px-1.5 py-2">
                                  <button onClick={handleScrollToTop} className="flex items-center justify-center justify-self-center w-12 h-12 rounded-full text-stone-600 active:bg-stone-400/20 transition-colors" aria-label="画面上部までスクロール">
                                          <ArrowUp size={24} />
                                      </button>
                                      <button onClick={(e) => isDropboxConnected ? handleManualSync(e.shiftKey) : handleConnectDropbox()} disabled={isSyncing} className="relative flex items-center justify-center justify-self-center w-12 h-12 rounded-full text-stone-600 active:bg-stone-400/20 transition-colors disabled:opacity-50" aria-label={syncError ? `同期に失敗しています（${syncError}）。タップで再試行` : syncMetadata.localChanges.length > 0 ? `同期（未送信の変更 ${syncMetadata.localChanges.length} 件）` : '同期'}>
                                          <RefreshCw size={24} className={isSyncing ? 'animate-spin' : ''} />
                                          {(syncError || syncMetadata.localChanges.length > 0) && (
                                              <span className={`absolute top-0.5 right-0.5 min-w-[16px] h-4 px-0.5 rounded-full text-[10px] font-bold text-white flex items-center justify-center ${syncError ? 'bg-red-500' : 'bg-blue-500'}`}>
                                                  {syncError ? '!' : syncMetadata.localChanges.length > 9 ? '9+' : syncMetadata.localChanges.length}
                                              </span>
                                          )}
                                      </button>
                                  <button onClick={handleRandomCard} className="col-start-4 flex items-center justify-center justify-self-center w-12 h-12 rounded-full text-stone-600 active:bg-stone-400/20 transition-colors" aria-label="ランダムにカードを表示">
                                          <Dices size={24} />
                                      </button>
                                      <button onClick={handleToggleSelection} className="col-start-5 flex items-center justify-center justify-self-center w-12 h-12 rounded-full text-stone-600 active:bg-stone-400/20 transition-colors" aria-label="複数選択">
                                          <SelectIcon size={24} />
                                      </button>
                                  <button onClick={openNewCardEditor} className="absolute left-1/2 -translate-x-1/2 -top-4 w-[60px] h-[60px] bg-paper bg-gradient-to-b from-white via-paper to-paper border border-t-[4px] border-t-blue-500 border-stone-300/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_3px_rgba(28,25,23,0.09),0_8px_20px_-6px_rgba(28,25,23,0.21),0_20px_40px_-16px_rgba(28,25,23,0.26)] flex items-center justify-center text-stone-800 active:brightness-95 transition" aria-label="新規カード">
                                      <Plus size={28} strokeWidth={2.4} />
                                  </button>
                              </div>
                          )}
                      </nav>
                  )}
              </div>
          </div>

          {/* 右側のカードエディタ - 画面全体の高さ (z-index 40) */}
          {activeSideCard && (
            <aside className="w-full md:w-[500px] md:flex-none border-l border-stone-300 bg-paper shadow-xl z-40 overflow-hidden transition-all duration-200 ease-in-out h-screen">
                <div className="h-full">
                    <Editor 
                      ref={sideEditorRef}
                      initialCard={activeSideCard}
                      allTitles={allTitles}
                      allCards={cards}
                      availableStacks={allStacks.map(s => s.name)}
                      dateFormat={dateFormat}
                      onSave={(data, close) => {
                          handleSaveCard(data);
                          if (close) handleCloseSide();
                      }}
                      onCancel={handleCloseSide}
                      onDelete={() => handleDeleteCard(activeSideCard.id)}
                      onNavigate={(term, e) => handleLinkClick(term, e)}
                      backlinks={sideBacklinks}
                      navTrail={resolveNavTrail(sideNavTrail)}
                      onTrailJump={(id) => handleTrailJump('side', id)}
                      onCreateLinkedCard={handleCreateLinkedCard}
                      onSwipeNavigate={(direction) => navigateCard(direction)}
                  />
                </div>
            </aside>
          )}
      </div>
    </div>
  );
}