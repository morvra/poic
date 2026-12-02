import React from 'react';
import { Card, CardType } from '../types';
import { formatTimestampByPattern, shortenDateFormat } from '../utils';
import { Clock, FileText, Lightbulb, CheckSquare, BookOpen, Plus } from 'lucide-react';

interface OutgoingLinkCardProps {
  title: string;
  card?: Card; // undefined の場合はファントム（未作成カードへのリンク）
  onClick: (cardTitle: string, e?: React.MouseEvent) => void;
  dateFormat: string;
}

// カード一覧（CardItem）と同じ配色・意匠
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

// Links（外向き）用の短いカード。本文スニペットは持たず、タイトルと日付だけ。
// 言及箇所の文脈は今開いているカードの本文自体にあるので、ここでは再掲しない。
export const OutgoingLinkCard: React.FC<OutgoingLinkCardProps> = ({
  title,
  card,
  onClick,
  dateFormat
}) => {
  // ファントム: 破線のゴーストカード
  if (!card) {
    return (
      <div
        className="relative w-full h-full bg-stone-50/60 border border-dashed border-stone-300 overflow-hidden cursor-pointer hover:bg-stone-100/70 transition-colors"
        onClick={(e) => onClick(title, e)}
      >
        <div className="p-2 flex flex-col h-full">
          <div className="mb-1.5 py-1">
            <h4 className="font-bold text-stone-500 text-sm sm:text-[13px] leading-tight line-clamp-2 break-words">
              <span className="inline-flex items-center align-[-4px] bg-stone-200/70 text-stone-500 px-1 sm:px-1.5 py-0.5 rounded mr-1.5">
                <Plus size={16} />
              </span>
              {title}
            </h4>
          </div>
          <div className="text-[11px] text-stone-400 leading-none mt-auto">
            未作成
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
        <div className="flex items-center gap-1 text-[11px] text-stone-400 font-mono leading-none mt-auto">
          <Clock size={12} />
          {formatTimestampByPattern(new Date(card.createdAt), shortenDateFormat(dateFormat))}
        </div>
      </div>
    </div>
  );
};
