import React from 'react';
import { Card, CardType } from '../types';
import { formatTimestampByPattern, shortenDateFormat } from '../utils';
import { Clock, FileText, Lightbulb, CheckSquare, BookOpen, ArrowDownLeft, ArrowLeftRight } from 'lucide-react';

export type LinkDirection = 'out' | 'in' | 'mutual' | null;

interface RelatedTileProps {
  card: Card;
  hop: 1 | 2;
  direction: LinkDirection; // hop1のみ: out=無印 / in=incoming / mutual=相互
  via?: string; // hop2のみ: 経由した1hopカードのタイトル
  onClick: (cardTitle: string, e?: React.MouseEvent) => void;
  dateFormat: string;
}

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

// 本文の冒頭をスニペットにする（画像記法は除き、リンクはテキストだけ残す）
const getOpeningSnippet = (body: string) => {
  const cleaned = body
    .replace(/!\[.*?\]\(https?:\/\/[^\)]+\)/g, '')
    .replace(/\[\[(.*?)\]\]/g, '$1')
    .replace(/\[(.*?)\]\(https?:\/\/[^\)]+\)/g, '$1')
    .trim();
  return cleaned.slice(0, 160);
};

// Cosense形式の関連タイル（ページのミニチュア）。
// 1hopは通常のカード意匠＋右下に方向マーカー、2hopは一段軽い意匠で via 表示。
export const RelatedTile: React.FC<RelatedTileProps> = ({
  card,
  hop,
  direction,
  via,
  onClick,
  dateFormat
}) => {
  const snippet = getOpeningSnippet(card.body);

  if (hop === 2) {
    return (
      <div
        className="relative w-full h-full bg-stone-100/70 border border-stone-200 overflow-hidden cursor-pointer hover:bg-stone-100 transition-colors"
        onClick={(e) => onClick(card.title, e)}
      >
        <div className="p-2 flex flex-col h-full">
          <div className="mb-1 py-0.5">
            <h4 className="font-bold text-stone-600 text-[13px] leading-tight line-clamp-2 break-words">
              <span className={`inline-flex items-center align-[-4px] ${TYPE_COLORS_BG[card.type]} px-1 py-0.5 rounded mr-1.5 opacity-80`} title={card.type}>
                <TypeIcon type={card.type} />
              </span>
              {card.title}
            </h4>
          </div>
          {snippet && (
            <p className="text-[12px] text-stone-500 leading-[1.6] line-clamp-3 flex-1 mb-2">
              {snippet}
            </p>
          )}
          <div className="text-[11px] text-stone-400 leading-none mt-auto truncate">
            via {via}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full h-full bg-paper bg-gradient-to-b from-white via-paper to-paper border border-t-[4px] ${TYPE_BORDER_COLOR[card.type]} shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(28,25,23,0.08),0_6px_16px_-6px_rgba(28,25,23,0.18),0_16px_32px_-16px_rgba(28,25,23,0.22)] border-stone-300/70 overflow-hidden cursor-pointer`}
      onClick={(e) => onClick(card.title, e)}
    >
      <div className="p-2 flex flex-col h-full">
        <div className="mb-1.5 py-1">
          <h4 className="font-bold text-ink text-sm sm:text-[13px] leading-tight line-clamp-2 break-words">
            <span className={`inline-flex items-center align-[-4px] ${TYPE_COLORS_BG[card.type]} px-1 sm:px-1.5 py-0.5 rounded mr-1.5`} title={card.type}>
              <TypeIcon type={card.type} />
            </span>
            {card.title}
          </h4>
        </div>
        {snippet && (
          <p className="text-[13px] text-ink/90 leading-[1.6] line-clamp-4 flex-1 mb-2">
            {snippet}
          </p>
        )}
        <div className="flex items-center gap-1 text-[11px] text-stone-400 font-mono leading-none mt-auto">
          <Clock size={12} />
          {formatTimestampByPattern(new Date(card.createdAt), shortenDateFormat(dateFormat))}
          {/* 方向マーカー（右下）: out=無印 / in=incoming / mutual=相互 */}
          {direction === 'in' && (
            <span className="ml-auto text-stone-400" title="incoming link">
              <ArrowDownLeft size={14} />
            </span>
          )}
          {direction === 'mutual' && (
            <span className="ml-auto text-stone-400" title="bidirectional link">
              <ArrowLeftRight size={14} />
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
