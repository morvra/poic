import React, { useState } from 'react';
import { Card, CardType } from '../types';
import { formatTimestampByPattern, shortenDateFormat } from '../utils';
import { ChevronRight, ChevronDown, Clock, FileText, Lightbulb, CheckSquare, BookOpen } from 'lucide-react';

interface LinkCardProps {
  card: Card;
  highlightTerm?: string;
  relatedLinks?: string[]; // 関連するカードタイトルの配列
  onClick: (cardTitle: string, e?: React.MouseEvent) => void;
  currentCardTitle?: string; // 現在開いているカードのタイトル（除外用）
  dateFormat: string;
}

// カード一覧（CardItem）と同じ配色・意匠に揃える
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

const TypeIcon = ({ type, className }: { type: CardType, className?: string }) => {
  switch (type) {
    case CardType.Record: return <FileText size={16} className={className} />;
    case CardType.Discovery: return <Lightbulb size={16} className={className} />;
    case CardType.GTD: return <CheckSquare size={16} className={className} />;
    case CardType.Reference: return <BookOpen size={16} className={className} />;
  }
};

export const LinkCard: React.FC<LinkCardProps> = ({
  card,
  highlightTerm,
  relatedLinks = [],
  onClick,
  currentCardTitle,
  dateFormat
}) => {
  const [isRelatedExpanded, setIsRelatedExpanded] = useState(false);

  // カード本文から該当箇所を抽出（前後の文脈を含む）
  const getContextSnippet = () => {
    if (!highlightTerm) return card.body.slice(0, 120);

    const escapedTerm = highlightTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(.{0,50}\\[\\[${escapedTerm}\\]\\].{0,50})`, 'i');
    const match = card.body.match(regex);

    return match ? match[1] : card.body.slice(0, 120);
  };

  const snippet = getContextSnippet();

  // 現在のカードとカード自身を除外
  const filteredRelatedLinks = relatedLinks.filter(
    link => link !== card.title && link !== currentCardTitle
  );

  return (
    <div
      className={`relative w-full h-full bg-paper bg-gradient-to-b from-white via-paper to-paper border border-t-[4px] ${TYPE_BORDER_COLOR[card.type]} shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(28,25,23,0.08),0_6px_16px_-6px_rgba(28,25,23,0.18),0_16px_32px_-16px_rgba(28,25,23,0.22)] border-stone-300/70 overflow-hidden cursor-pointer`}
      onClick={(e) => {
        // 関連セクションのクリックは伝播させない
        if ((e.target as HTMLElement).closest('.related-section')) {
          return;
        }
        onClick(card.title, e);
      }}
    >
      <div className="p-2 flex flex-col h-full">
        {/* タイトル（種別アイコンはタイトル文中のインライン要素。一覧と同じ） */}
        <div className="mb-1.5 py-1">
          <h4 className="font-bold text-ink text-sm sm:text-[13px] leading-tight line-clamp-2 break-words">
            <span className={`inline-flex items-center align-[-4px] ${TYPE_COLORS_BG[card.type]} px-1 sm:px-1.5 py-0.5 rounded mr-1.5`} title={card.type}>
              <TypeIcon type={card.type} />
            </span>
            {card.title}
          </h4>
        </div>

        {/* メタ情報（日時・スタック） */}
        <div className="flex flex-nowrap items-center gap-1.5 text-[11px] text-stone-400 font-mono mb-2 leading-none overflow-hidden">
          <span className="flex items-center gap-1 shrink-0">
            <Clock size={12} />
            {formatTimestampByPattern(new Date(card.createdAt), shortenDateFormat(dateFormat))}
          </span>
          {card.stacks && card.stacks.length > 0 && (
            <div className="flex gap-1 ml-auto min-w-0">
              {card.stacks.map((stack, idx) => (
                <span
                  key={stack}
                  className={`bg-stone-100 text-stone-500 px-1.5 py-0.5 rounded truncate max-w-[64px] sm:max-w-[120px] ${idx > 0 ? 'hidden sm:block' : ''}`}
                >
                  {stack}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* 本文スニペット（リンク言及箇所の前後） */}
        <p className="text-[13px] text-ink/90 leading-[1.6] line-clamp-5 flex-1 mb-2">
          {snippet}
        </p>

        {/* 関連リンクセクション（折りたたみ可） */}
        {filteredRelatedLinks.length > 0 && (
          <div className="related-section pt-2 border-t border-stone-200/50 mt-auto">
            <button
              onClick={(e) => {
                e.stopPropagation();
                setIsRelatedExpanded(!isRelatedExpanded);
              }}
              className="flex items-center gap-1 text-xs text-stone-400 hover:text-stone-600 transition-colors w-full"
            >
              {isRelatedExpanded ? (
                <ChevronDown size={12} />
              ) : (
                <ChevronRight size={12} />
              )}
              <span>関連 ({filteredRelatedLinks.length}件)</span>
            </button>

            {isRelatedExpanded && (
              <div className="flex flex-wrap gap-1 mt-2">
                {filteredRelatedLinks.map((link, idx) => (
                  <button
                    key={idx}
                    onClick={(e) => {
                      e.stopPropagation();
                      onClick(link, e);
                    }}
                    className="text-[12px] bg-stone-200/50 hover:bg-stone-300/50 px-1.5 py-0.5 rounded text-stone-600 hover:text-stone-800 transition-colors"
                  >
                    {link}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
