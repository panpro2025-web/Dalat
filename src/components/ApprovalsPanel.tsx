import { useState } from 'react';
import {
  Check,
  Clock,
  ExternalLink,
  MapPin,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { ChangeRequest, Family, ItineraryItem } from '../types';
import { formatDateTime } from '../utils/calculations';

interface ApprovalsPanelProps {
  requests: ChangeRequest[];
  busyId: string | null;
  onApprove: (request: ChangeRequest) => void;
  onReject: (request: ChangeRequest, reason?: string) => void;
  onDelete: (requestId: string) => void;
  onClearReviewed: () => void;
}

const STOP_TYPE_LABELS: Record<ItineraryItem['stopType'], string> = {
  start: 'Bắt đầu',
  stop: 'Điểm dừng',
  end: 'Kết thúc',
};

function formatRoomText(fam: Family): string {
  if (!fam.hasRoom) return 'Không đặt phòng';
  return `Có phòng (${Math.max(1, fam.rooms || 1)} phòng)`;
}

function DiffRow({
  label,
  prev,
  next,
}: {
  label: string;
  prev?: string;
  next: string;
}) {
  const changed = prev !== undefined && prev !== next;
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
      <span className="text-slate-500 dark:text-slate-400 shrink-0">{label}:</span>
      {changed ? (
        <span className="flex flex-wrap items-baseline gap-1.5">
          <span className="line-through text-slate-400 dark:text-slate-500">{prev}</span>
          <span aria-hidden="true" className="text-slate-400">
            →
          </span>
          <span className="font-semibold text-emerald-700 dark:text-emerald-300">
            {next}
          </span>
        </span>
      ) : (
        <span className="font-medium text-slate-800 dark:text-slate-200">{next}</span>
      )}
    </div>
  );
}

export function ApprovalsPanel({
  requests,
  busyId,
  onApprove,
  onReject,
  onDelete,
  onClearReviewed,
}: ApprovalsPanelProps) {
  const [filter, setFilter] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const pendingList = requests.filter((r) => r.status === 'pending');
  const approvedList = requests.filter((r) => r.status === 'approved');
  const rejectedList = requests.filter((r) => r.status === 'rejected');
  const reviewedCount = approvedList.length + rejectedList.length;

  const visibleList =
    filter === 'pending'
      ? pendingList
      : filter === 'approved'
      ? approvedList
      : rejectedList;

  const actionMeta = (action: ChangeRequest['action']) => {
    if (action === 'add') {
      return {
        label: 'Thêm mới',
        cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60',
      };
    }
    if (action === 'delete') {
      return {
        label: 'Xóa',
        cls: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60',
      };
    }
    return {
      label: 'Chỉnh sửa',
      cls: 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60',
    };
  };

  return (
    <section
      id="admin-approvals"
      aria-label="Duyệt đề xuất thay đổi"
      className="bg-white dark:bg-[#131E24] rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Duyệt đề xuất từ các gia đình
            </h3>
            {pendingList.length > 0 && (
              <span className="px-2 py-0.5 rounded-md text-xs font-bold tabular-nums bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300">
                {pendingList.length} chờ duyệt
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Thay đổi về gia đình và lộ trình do thành viên gửi sẽ lưu vào dữ liệu chính thức sau khi Admin bấm duyệt.
          </p>
        </div>

        {reviewedCount > 0 && filter !== 'pending' && (
          <button
            type="button"
            onClick={onClearReviewed}
            className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline self-start sm:self-center cursor-pointer whitespace-nowrap"
          >
            Xóa lịch sử đã xử lý ({reviewedCount})
          </button>
        )}
      </div>

      {/* Segmented filter */}
      <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
        {(
          [
            { key: 'pending', label: `Chờ duyệt (${pendingList.length})` },
            { key: 'approved', label: `Đã duyệt (${approvedList.length})` },
            { key: 'rejected', label: `Từ chối (${rejectedList.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`min-h-[38px] px-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer tabular-nums whitespace-nowrap ${
              filter === tab.key
                ? 'bg-white dark:bg-[#131E24] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {visibleList.length === 0 ? (
        <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
          {filter === 'pending'
            ? 'Hiện không có đề xuất nào đang chờ duyệt.'
            : filter === 'approved'
            ? 'Chưa có đề xuất nào được duyệt.'
            : 'Chưa có đề xuất nào bị từ chối.'}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleList.map((req) => {
            const act = actionMeta(req.action);
            const isBusy = busyId === req.id;
            const isFamily = req.entity === 'family';
            const EntityIcon = isFamily ? Users : MapPin;
            const fam = req.familyPayload;
            const prevFam = req.previousFamily;
            const iti = req.itineraryPayload;
            const prevIti = req.previousItinerary;
            const isRejectOpen = rejectingId === req.id;

            return (
              <div
                key={req.id}
                className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3"
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                        <EntityIcon className="w-3.5 h-3.5 text-[#0E7C86] dark:text-[#22B8C7]" />
                        {isFamily ? 'Gia đình' : 'Lộ trình'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md font-semibold ${act.cls}`}>
                        {act.label}
                      </span>
                      <span className="text-slate-400 dark:text-slate-500 tabular-nums inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDateTime(req.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Người gửi:{' '}
                      <strong className="font-semibold text-slate-800 dark:text-slate-200">
                        {req.submittedBy}
                      </strong>
                    </p>
                  </div>

                  {req.status !== 'pending' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onDelete(req.id)}
                      aria-label="Xóa mục lịch sử"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Full payload preview / diff */}
                <div className="rounded-lg bg-white dark:bg-[#131E24] border border-slate-200/70 dark:border-slate-800 p-3 space-y-1.5">
                  {isFamily && req.action !== 'delete' && fam && (
                    <>
                      <DiffRow
                        label="Tên gia đình"
                        prev={prevFam?.name}
                        next={fam.name}
                      />
                      <DiffRow
                        label="Người lớn"
                        prev={prevFam ? `${prevFam.adults} người` : undefined}
                        next={`${fam.adults} người`}
                      />
                      <DiffRow
                        label="Trẻ nhỏ"
                        prev={prevFam ? `${prevFam.children} người` : undefined}
                        next={`${fam.children} người`}
                      />
                      <DiffRow
                        label="Phòng lưu trú"
                        prev={prevFam ? formatRoomText(prevFam) : undefined}
                        next={formatRoomText(fam)}
                      />
                    </>
                  )}

                  {isFamily && req.action === 'delete' && (
                    <div className="text-xs text-rose-700 dark:text-rose-300 space-y-0.5">
                      <p className="font-semibold">
                        Yêu cầu xóa gia đình: {prevFam?.name || req.targetId}
                      </p>
                      {prevFam && (
                        <p className="text-slate-500 dark:text-slate-400">
                          {prevFam.adults} lớn, {prevFam.children} nhỏ · {formatRoomText(prevFam)}
                        </p>
                      )}
                      <p className="text-[11px] text-rose-600/90 dark:text-rose-400">
                        Lưu ý: duyệt xóa sẽ xóa luôn các khoản ứng/chi gắn với gia đình này.
                      </p>
                    </div>
                  )}

                  {!isFamily && req.action !== 'delete' && iti && (
                    <>
                      <DiffRow
                        label="Loại mốc"
                        prev={prevIti ? STOP_TYPE_LABELS[prevIti.stopType] : undefined}
                        next={STOP_TYPE_LABELS[iti.stopType]}
                      />
                      <DiffRow
                        label="Tên chặng"
                        prev={prevIti?.title}
                        next={iti.title}
                      />
                      <DiffRow
                        label="Bắt đầu"
                        prev={prevIti ? formatDateTime(prevIti.startTime) : undefined}
                        next={formatDateTime(iti.startTime)}
                      />
                      {(iti.endTime || prevIti?.endTime) && (
                        <DiffRow
                          label="Kết thúc"
                          prev={
                            prevIti?.endTime
                              ? formatDateTime(prevIti.endTime)
                              : prevIti
                              ? 'Không có'
                              : undefined
                          }
                          next={iti.endTime ? formatDateTime(iti.endTime) : 'Không có'}
                        />
                      )}
                      <DiffRow
                        label="Địa điểm"
                        prev={prevIti?.location}
                        next={iti.location}
                      />
                      {(iti.note || prevIti?.note) && (
                        <DiffRow
                          label="Ghi chú"
                          prev={prevIti ? prevIti.note || 'Không có' : undefined}
                          next={iti.note || 'Không có'}
                        />
                      )}
                      {iti.mapLink && (
                        <div className="flex items-center gap-1.5 text-xs pt-0.5">
                          <span className="text-slate-500 dark:text-slate-400">Bản đồ:</span>
                          <a
                            href={
                              /^https?:\/\//i.test(iti.mapLink)
                                ? iti.mapLink
                                : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(iti.mapLink)}`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0E7C86] dark:text-[#22B8C7] hover:underline truncate"
                          >
                            <span className="truncate max-w-[220px]">{iti.mapLink}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </div>
                      )}
                    </>
                  )}

                  {!isFamily && req.action === 'delete' && (
                    <div className="text-xs text-rose-700 dark:text-rose-300 space-y-0.5">
                      <p className="font-semibold">
                        Yêu cầu xóa chặng: {prevIti?.title || req.targetId}
                      </p>
                      {prevIti && (
                        <p className="text-slate-500 dark:text-slate-400">
                          {formatDateTime(prevIti.startTime)} · {prevIti.location}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {req.requestNote && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 italic">
                    Lời nhắn: “{req.requestNote}”
                  </p>
                )}

                {req.status === 'rejected' && req.rejectReason && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">
                    Lý do từ chối: {req.rejectReason}
                  </p>
                )}

                {req.status !== 'pending' && req.reviewedAt && (
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {req.status === 'approved' ? 'Đã duyệt' : 'Đã từ chối'} lúc{' '}
                    {formatDateTime(req.reviewedAt)}
                    {req.reviewedBy ? ` · ${req.reviewedBy}` : ''}
                  </p>
                )}

                {/* Action buttons for pending items */}
                {req.status === 'pending' && (
                  <div className="space-y-2 pt-0.5">
                    {isRejectOpen ? (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Lý do từ chối (tùy chọn)..."
                          maxLength={200}
                          className="flex-1 min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#131E24] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                        />
                        <div className="flex gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(null);
                              setRejectReason('');
                            }}
                            className="min-h-[38px] px-3 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              onReject(req, rejectReason.trim() || undefined);
                              setRejectingId(null);
                              setRejectReason('');
                            }}
                            className="min-h-[38px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                          >
                            Xác nhận từ chối
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onApprove(req)}
                          className="flex-1 sm:flex-none min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Check className="w-4 h-4" />
                          <span>{isBusy ? 'Đang lưu...' : 'Duyệt & Lưu'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectingId(req.id);
                            setRejectReason('');
                          }}
                          className="min-h-[40px] px-3.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-slate-700 dark:text-slate-200 hover:text-rose-700 dark:hover:text-rose-300 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                          <span>Từ chối</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
