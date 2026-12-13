import React, { useState } from 'react';
import { Card, CardType, SortOrder } from '../types';
import { formatTimestampByPattern, formatDateWithDay, parseTitleAsLink, shortenDateFormat } from '../utils';
import { CardRenderer } from './CardRenderer';
import { Clock, CheckCircle, Circle, FileText, Lightbulb, CheckSquare, BookOpen, Square, Trash2, Pin, Link } from 'lucide-react';

interface CardItemProps {
  card: Card;
  dateFormat: string;
  sortOrder?: SortOrder;
  onClick: (card: Card, e: React.MouseEvent) => void; 
  onLinkClick: (term: string) => void;
  onToggleComplete?: (id: string) => void;
  onStackClick?: (stack: string) => void;
  onTogglePin?: (id: string) => void;
  style?: React.CSSProperties;
  domId?: string; 
  
  isSelectionMode?: boolean;
  isSelected?: boolean;
  onSelect?: (id: string) => void;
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
}

const TypeIcon = ({ type, className }: { type: CardType, className?: string }) => {
    switch (type) {
        case CardType.Record: return <FileText size={16} className={className} />;
        case CardType.Discovery: return <Lightbulb size={16} className={className} />;
        case CardType.GTD: return <CheckSquare size={16} className={className} />;
        case CardType.Reference: return <BookOpen size={16} className={className} />;
    }
};

export const CardItem: React.FC<CardItemProps> = ({ 
  card, 
  dateFormat, 
  sortOrder,
  onClick, 
  onLinkClick, 
  onToggleComplete, 
  onStackClick, 
  onTogglePin, 
  style, 
  domId,
  isSelectionMode, 
  isSelected, 
  onSelect
}) => {
  const isGTD = card.type === CardType.GTD;
  const typeBadgeClass = TYPE_COLORS_BG[card.type];
  const borderClass = TYPE_BORDER_COLOR[card.type];
  const displayTimestamp = sortOrder?.startsWith('updated') ? card.updatedAt : card.createdAt;
  const handleClick = (e: React.MouseEvent) => {
    if (isSelectionMode && onSelect) {
      e.preventDefault();
      onSelect(card.id);
    } else {
      onClick(card, e);
    }
  };

  // Markdown画像を含むカードは、一覧では本文を出さず最初の画像だけを表示する
  const imageMatch = card.body.match(/!\[(.*?)\]\((https?:\/\/[^\)]+)\)/);
  const previewImage = imageMatch ? { alt: imageMatch[1], url: imageMatch[2] } : null;

  // 縦長の画像（スマホのスクショ等）は contain だと細い帯になって見にくいため、
  // 縦横比が 4:5 より縦長なら横幅に合わせて中央基準で切り取る。正方形に近い形は全体を見せる。
  const [tallImageUrl, setTallImageUrl] = useState<string | null>(null);
  const previewIsTall = !!previewImage && tallImageUrl === previewImage.url;

  return (
    <div
      id={domId}
      onClick={handleClick}
      className={`
        group relative w-full h-48 bg-paper bg-gradient-to-b from-white via-paper to-paper border border-t-[4px] ${borderClass}
        shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(28,25,23,0.08),0_6px_16px_-6px_rgba(28,25,23,0.18),0_16px_32px_-16px_rgba(28,25,23,0.22)]
        hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_3px_rgba(28,25,23,0.09),0_8px_20px_-6px_rgba(28,25,23,0.21),0_20px_40px_-16px_rgba(28,25,23,0.26)]
        transition-all duration-200 cursor-pointer
        mb-1 overflow-hidden
        ${isSelected ? 'border-stone-400 bg-stone-50 ring-2 ring-stone-400' : 'border-stone-300/70'}
      `}
      style={style}
    >
      <div className="p-2 flex flex-col h-full">
        {/* Header: Title and Type（アイコン等はタイトル文中のインライン要素として置き、2行目はアイコンの下に回り込む） */}
        <div className="flex items-start justify-between mb-1.5 py-1 gap-1.5 sm:gap-3">
            <div className="flex-1 min-w-0">
                <h3 className={`font-bold text-ink text-sm sm:text-[13px] leading-tight line-clamp-2 break-words group-hover:text-stone-700 transition-colors ${card.completed ? 'text-stone-400' : ''}`}>
                  {isSelectionMode && (
                    <span className="inline-block align-[-4px] text-stone-400 mr-1.5">
                      {isSelected ? <CheckSquare size={20} className="text-blue-600" /> : <Square size={20} />}
                    </span>
                  )}
                  <span className={`inline-flex items-center align-[-4px] ${typeBadgeClass} px-1 sm:px-1.5 py-0.5 rounded mr-1.5`} title={card.type}>
                      <TypeIcon type={card.type} />
                  </span>
                  {onTogglePin && !isSelectionMode && card.isPinned && (
                      <button
                          onClick={(e) => { e.stopPropagation(); onTogglePin(card.id); }}
                          className="inline-block align-[-4px] text-yellow-500 hover:text-stone-400 transition-colors mr-1.5"
                          title="ピン留めを解除"
                      >
                          <Pin size={16} fill="currentColor" />
                      </button>
                  )}
                  {card.title}
                </h3>
            </div>
            
            <div className="flex items-center gap-2 shrink-0">
                {(() => {
                    const titleLink = parseTitleAsLink(card.title);
                    if (titleLink && !isSelectionMode) {
                        return (
                            <a
                                href={titleLink.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-stone-400 hover:text-blue-600 transition-colors"
                                title={titleLink.url}
                            >
                                <Link size={18} />
                            </a>
                        );
                    }
                    if (isGTD && onToggleComplete && !isSelectionMode) {
                        return (
                            <button
                                onClick={(e) => { e.stopPropagation(); onToggleComplete(card.id); }}
                                className="text-stone-400 hover:text-green-600 transition-colors"
                            >
                                {card.completed ? <CheckCircle size={18} className="text-green-600" /> : <Circle size={18} />}
                            </button>
                        );
                    }
                    return null;
                })()}
            </div>
        </div>

        {/* Metadata Row */}
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 sm:gap-3 text-[11px] text-stone-400 font-mono mb-2 leading-none overflow-hidden">
             <span className="flex items-center gap-1 shrink-0">
                <Clock size={12} />
                {formatTimestampByPattern(new Date(displayTimestamp), shortenDateFormat(dateFormat))}
             </span>
             {isGTD && card.dueDate && (
                <span className={`flex items-center gap-1 whitespace-nowrap ${card.dueDate < Date.now() && !card.completed ? 'text-red-500 font-bold' : ''}`}>
                  Due: {formatDateWithDay(card.dueDate)}
                </span>
             )}
             {card.stacks && card.stacks.length > 0 && (
                <div className="flex gap-1 ml-auto min-w-0">
                    {card.stacks.map((stack, idx) => (
                        <button 
                        key={stack} 
                        onClick={(e) => { e.stopPropagation(); if(onStackClick && !isSelectionMode) onStackClick(stack); }}
                        className={`bg-stone-100 text-stone-500 px-1.5 py-0.5 rounded hover:bg-stone-200 cursor-pointer transition-colors hover:text-stone-700 truncate max-w-[64px] sm:max-w-[120px] ${idx > 0 ? 'hidden sm:block' : ''}`}
                        >
                        {stack}
                        </button>
                    ))}
                </div>
             )}
        </div>

        {/* Body Preview */}
        {previewImage ? (
          <div className="relative flex-1 min-h-0">
              <img
                src={previewImage.url}
                alt={previewImage.alt}
                title={previewImage.alt || previewImage.url}
                loading="lazy"
                onLoad={(e) => {
                  const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                  if (w > 0 && h / w > 1.25) setTallImageUrl(previewImage.url);
                }}
                className="block w-full h-full rounded-sm"
                style={{ objectFit: previewIsTall ? 'cover' : 'contain', objectPosition: 'center' }}
              />
          </div>
        ) : (
          <div className="relative flex-1 min-h-0">
             <div className="line-clamp-5 font-sans text-sm text-ink/90 leading-relaxed">
                <CardRenderer content={card.body} onLinkClick={onLinkClick} sizeClassName="text-[13px] leading-[1.6]" />
             </div>
          </div>
        )}
      </div>
    </div>
  );
};