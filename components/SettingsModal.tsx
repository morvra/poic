import React, { useState } from 'react';
import { X, Settings, Trash2, Download, RotateCcw } from 'lucide-react';
import { formatTimestampByPattern } from '../utils';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  dateFormat: string;
  onDateFormatChange: (format: string) => void;
  cardCount: number;
  onDeleteAllCards: () => void;
  onExportCards: () => void;
  onResetLocalData: () => void;
  isDropboxConnected: boolean;
  pendingChanges: number;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ 
  isOpen, 
  onClose, 
  dateFormat, 
  onDateFormatChange,
  cardCount,
  onDeleteAllCards,
  onExportCards,
  onResetLocalData,
  isDropboxConnected,
  pendingChanges
}) => {
  const [confirmingDeleteAll, setConfirmingDeleteAll] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);

  if (!isOpen) return null;

  const now = new Date();

  // 閉じる時は確認パネルの状態も戻す（次に開いた時に確認画面から始まらないように）
  const handleClose = () => {
    setConfirmingDeleteAll(false);
    setConfirmingReset(false);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-stone-900/20 backdrop-blur-[1px]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) handleClose(); }}
    >
      <div className="bg-white p-6 rounded-lg shadow-xl max-w-sm w-full max-h-[calc(100dvh-2rem)] overflow-y-auto border border-stone-200 animate-in zoom-in-95 duration-200">
        <div className="flex justify-between items-center mb-6">
          <h3 className="text-lg font-bold text-stone-800 flex items-center gap-2">
            <Settings size={20} />
            設定
          </h3>
          <button onClick={handleClose} className="text-stone-400 hover:text-stone-600">
            <X size={20} />
          </button>
        </div>

        <div className="mb-6">
          <label className="text-xs font-bold text-stone-400 uppercase block mb-3">タイムスタンプ形式 (Alt + T)</label>
          
          <input
            type="text"
            value={dateFormat}
            onChange={(e) => onDateFormatChange(e.target.value)}
            className="w-full border border-stone-300 rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 font-mono placeholder-stone-300"
            placeholder="YYYY/MM/DD ddd HH:mm"
          />

          <div className="mt-3 bg-stone-50 p-2 rounded border border-stone-100">
            <p className="text-xs text-stone-500 mb-1">プレビュー:</p>
            <p className="text-sm font-mono font-bold text-stone-800">
              {formatTimestampByPattern(now, dateFormat)}
            </p>
          </div>

          <div className="mt-4">
            <p className="text-[10px] font-bold text-stone-400 uppercase mb-2">使用可能なパターン</p>
            <ul className="text-xs text-stone-500 space-y-1 font-mono">
              <li><span className="font-bold text-stone-700">YYYY</span> : 年 (2024)</li>
              <li><span className="font-bold text-stone-700">MM</span> &nbsp; : 月 (01-12)</li>
              <li><span className="font-bold text-stone-700">DD</span> &nbsp; : 日 (01-31)</li>
              <li><span className="font-bold text-stone-700">ddd</span> : 曜日 (Sun-Sat)</li>
              <li><span className="font-bold text-stone-700">HH</span> &nbsp; : 時 (00-23)</li>
              <li><span className="font-bold text-stone-700">mm</span> &nbsp; : 分 (00-59)</li>
            </ul>
          </div>
        </div>

        <div className="mb-6 pt-6 border-t border-stone-200">
          <label className="text-xs font-bold text-stone-400 uppercase block mb-3">データ管理</label>
          <p className="text-xs text-stone-500 mb-3">現在のカード： {cardCount} 件</p>

          <button
            onClick={onExportCards}
            disabled={cardCount === 0}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-stone-300 text-stone-700 text-sm font-bold hover:bg-stone-50 transition-colors disabled:opacity-40 disabled:hover:bg-transparent mb-2"
          >
            <Download size={16} />
            カードをエクスポート
          </button>
          <p className="text-[11px] text-stone-400 mb-4">全カードを JSON ファイルで保存します。削除前のバックアップ用。</p>

          {!confirmingReset ? (
            <button
              onClick={() => { setConfirmingReset(true); setConfirmingDeleteAll(false); }}
              className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-stone-300 text-stone-700 text-sm font-bold hover:bg-stone-50 transition-colors mb-4"
            >
              <RotateCcw size={16} />
              このデバイスのデータを初期化
            </button>
          ) : (
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3 mb-4">
              <p className="text-sm font-bold text-amber-800 mb-1">このデバイスのデータを初期化します</p>
              {isDropboxConnected ? (
                <p className="text-xs text-amber-700 mb-3">このデバイスに保存されたカードデータを消去し、Dropboxから取り直します。Dropbox側のカードは消えません。{pendingChanges > 0 && `未送信の変更が ${pendingChanges} 件あります。初期化すると失われます。`}</p>
              ) : (
                <p className="text-xs text-amber-700 mb-3">Dropboxに接続していないため、取り直す先がありません。初期化するとカードはすべて消えます。</p>
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => { onResetLocalData(); }}
                  className="flex-1 px-4 py-2 rounded-md bg-amber-600 text-white text-sm font-bold hover:bg-amber-700 transition-colors"
                >
                  初期化する
                </button>
                <button
                  onClick={() => setConfirmingReset(false)}
                  className="flex-1 px-4 py-2 rounded-md bg-white border border-stone-300 text-stone-600 text-sm font-bold hover:bg-stone-50 transition-colors"
                >
                  やめる
                </button>
              </div>
            </div>
          )}

          {!confirmingDeleteAll ? (
            <button
              onClick={() => { setConfirmingDeleteAll(true); setConfirmingReset(false); }}
              disabled={cardCount === 0}
              className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-red-300 text-red-600 text-sm font-bold hover:bg-red-50 transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <Trash2 size={16} />
              すべてのカードを削除
            </button>
          ) : (
            <div className="bg-red-50 border border-red-200 rounded-md p-3">
              <p className="text-sm font-bold text-red-700 mb-1">{cardCount} 件のカードをすべて削除します</p>
              <p className="text-xs text-red-600 mb-3">この操作は元に戻せません。Dropboxに接続している場合は、同期時に削除が反映され、他のデバイスからも消えます。</p>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    onDeleteAllCards();
                    handleClose();
                  }}
                  className="flex-1 px-4 py-2 rounded-md bg-red-600 text-white text-sm font-bold hover:bg-red-700 transition-colors"
                >
                  削除する
                </button>
                <button
                  onClick={() => setConfirmingDeleteAll(false)}
                  className="flex-1 px-4 py-2 rounded-md bg-white border border-stone-300 text-stone-600 text-sm font-bold hover:bg-stone-50 transition-colors"
                >
                  やめる
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button 
            onClick={handleClose}
            className="px-4 py-2 rounded-md bg-stone-800 text-white hover:bg-stone-900 font-medium transition-colors"
          >
            完了
          </button>
        </div>
      </div>
    </div>
  );
};