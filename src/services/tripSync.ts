import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  TRIP_DOC_ID,
} from '../firebase';
import type {
  Advance,
  AppState,
  AuditLog,
  ChangeRequest,
  Expense,
  Family,
  ItineraryItem,
  QrAccount,
  SettlementStatus,
  TripSettings,
} from '../types';
import { compareItineraryItems } from '../utils/calculations';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const PIN_RE = /^[0-9]{4,6}$/;
const MAX_IMAGE_LEN = 540000;

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
  if (cleaned && SAFE_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now()}`;
}

function clampStr(value: string | undefined, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

function tripRef() {
  return doc(db, 'trips', TRIP_DOC_ID);
}

function subCol(name: string) {
  return collection(db, 'trips', TRIP_DOC_ID, name);
}

function subDoc(name: string, id: string) {
  return doc(db, 'trips', TRIP_DOC_ID, name, id);
}

/* ==================== PAYLOAD BUILDERS (MATCH BLUEPRINT + RULES) ==================== */

function toTripPayload(settings: TripSettings) {
  return {
    tripName: clampStr(settings.tripName, 160) || 'Kế Hoạch Du Lịch Chung',
    startDate: clampStr(settings.startDate, 20),
    endDate: clampStr(settings.endDate, 20),
    location: clampStr(settings.location, 160),
    adultWeight: Math.max(0, Math.min(10, Number(settings.adultWeight) || 1)),
    childWeight: Math.max(0, Math.min(10, Number(settings.childWeight) || 0)),
    seeded: true,
    updatedAt: serverTimestamp(),
  };
}

function toPrivateConfigPayload(adminPin: string, hasCustomPin: boolean) {
  const cleanPin = PIN_RE.test(adminPin) ? adminPin : '123456';
  return {
    adminPin: cleanPin,
    hasCustomPin: Boolean(hasCustomPin),
    updatedAt: serverTimestamp(),
  };
}

function toFamilyPayload(family: Family, order?: number) {
  const id = sanitizeId(family.id, 'fam');
  const payload: Record<string, unknown> = {
    id,
    name: clampStr(family.name, 120) || 'Gia đình',
    adults: Math.max(0, Math.min(50, Math.round(Number(family.adults) || 0))),
    children: Math.max(0, Math.min(50, Math.round(Number(family.children) || 0))),
    hasRoom: Boolean(family.hasRoom),
    rooms: family.hasRoom
      ? Math.max(1, Math.min(50, Math.round(Number(family.rooms) || 1)))
      : 0,
    color: clampStr(family.color, 24) || '#0E7C86',
    avatarText: clampStr(family.avatarText, 6) || 'GD',
    updatedAt: serverTimestamp(),
  };
  if (typeof order === 'number' && Number.isInteger(order) && order >= 0 && order <= 1000) {
    payload.order = order;
  }
  return { id, payload };
}

function toAdvancePayload(advance: Advance) {
  const id = sanitizeId(advance.id, 'adv');
  return {
    id,
    payload: {
      id,
      familyId: sanitizeId(advance.familyId, 'fam'),
      amount: Math.max(1, Math.min(10_000_000_000, Number(advance.amount) || 1)),
      type: advance.type === 'withdraw' ? 'withdraw' : 'advance',
      dateTime: clampStr(advance.dateTime, 40),
      note: clampStr(advance.note, 300),
      updatedAt: serverTimestamp(),
    },
  };
}

function toExpensePayload(expense: Expense) {
  const id = sanitizeId(expense.id, 'exp');
  const validCat = ['food', 'fuel', 'lodging', 'tickets', 'other'].includes(expense.category)
    ? expense.category
    : 'other';
  const payload: Record<string, unknown> = {
    id,
    title: clampStr(expense.title, 160) || 'Khoản chi',
    quantity: Math.max(0.01, Math.min(100_000, Number(expense.quantity) || 1)),
    unitPrice: Math.max(1, Math.min(10_000_000_000, Number(expense.unitPrice) || 1)),
    category: validCat,
    familyId: sanitizeId(expense.familyId, 'fam'),
    dateTime: clampStr(expense.dateTime, 40),
    note: clampStr(expense.note, 400),
    updatedAt: serverTimestamp(),
  };
  if (expense.receiptImage && expense.receiptImage.length <= MAX_IMAGE_LEN) {
    payload.receiptImage = expense.receiptImage;
  }
  return { id, payload };
}

function toItineraryPayload(item: ItineraryItem) {
  const id = sanitizeId(item.id, 'iti');
  const validStop = ['start', 'stop', 'end'].includes(item.stopType) ? item.stopType : 'stop';
  const payload: Record<string, unknown> = {
    id,
    title: clampStr(item.title, 160) || 'Chặng',
    startTime: clampStr(item.startTime, 40),
    location: clampStr(item.location, 200) || 'Đang cập nhật',
    stopType: validStop,
    updatedAt: serverTimestamp(),
  };
  const endTime = clampStr(item.endTime, 40);
  if (endTime) payload.endTime = endTime;
  const mapLink = clampStr(item.mapLink, 500);
  if (mapLink) payload.mapLink = mapLink;
  const note = clampStr(item.note, 400);
  if (note) payload.note = note;
  return { id, payload };
}

function toQrPayload(account: QrAccount) {
  const id = sanitizeId(account.id, 'qr');
  const payload: Record<string, unknown> = {
    id,
    label: clampStr(account.label, 120) || 'Tài khoản QR',
    accountName: clampStr(account.accountName, 120) || 'CHU TAI KHOAN',
    bankCode: clampStr(account.bankCode, 20),
    bankName: clampStr(account.bankName, 160),
    accountNumber: clampStr(account.accountNumber, 40),
    transferNote: clampStr(account.transferNote, 160),
    mode: account.mode === 'upload' ? 'upload' : 'vietqr',
    isDefault: Boolean(account.isDefault),
    isActive: Boolean(account.isActive),
    updatedAt: serverTimestamp(),
  };
  if (
    typeof account.defaultAmount === 'number' &&
    Number.isFinite(account.defaultAmount) &&
    account.defaultAmount >= 0
  ) {
    payload.defaultAmount = Math.min(10_000_000_000, account.defaultAmount);
  }
  if (account.customImage && account.customImage.length <= MAX_IMAGE_LEN) {
    payload.customImage = account.customImage;
  }
  return { id, payload };
}

function toSettlementPayload(familyId: string, status: SettlementStatus) {
  const id = sanitizeId(familyId, 'fam');
  const payload: Record<string, unknown> = {
    familyId: id,
    settled: Boolean(status.settled),
    updatedAt: serverTimestamp(),
  };
  if (status.settled && status.settledAt) {
    payload.settledAt = clampStr(status.settledAt, 40);
  }
  if (status.settled && typeof status.amount === 'number' && Number.isFinite(status.amount)) {
    payload.amount = Math.max(-10_000_000_000, Math.min(10_000_000_000, Math.round(status.amount)));
  }
  return { id, payload };
}

function toLogPayload(log: AuditLog) {
  const id = sanitizeId(log.id, 'log');
  const validAction = ['add', 'edit', 'delete', 'settings', 'reset'].includes(log.action)
    ? log.action
    : 'edit';
  const validEntity = [
    'family',
    'advance',
    'expense',
    'qr',
    'itinerary',
    'settings',
    'system',
  ].includes(log.entity)
    ? log.entity
    : 'system';
  return {
    id,
    payload: {
      id,
      timestamp: clampStr(log.timestamp, 40) || new Date().toISOString(),
      action: validAction,
      entity: validEntity,
      summary: clampStr(log.summary, 400) || 'Cập nhật dữ liệu',
    },
  };
}

/* ==================== LIVE REAL-TIME SUBSCRIPTIONS ==================== */

export interface TripSubscriptionCallbacks {
  onTripRoot: (exists: boolean, settings?: Partial<TripSettings>) => void;
  onFamilies: (families: Family[]) => void;
  onAdvances: (advances: Advance[]) => void;
  onExpenses: (expenses: Expense[]) => void;
  onItinerary: (items: ItineraryItem[]) => void;
  onQrAccounts: (accounts: QrAccount[]) => void;
  onSettlements: (settlements: Record<string, SettlementStatus>) => void;
  onLogs: (logs: AuditLog[]) => void;
  onError?: (error: unknown) => void;
}

/**
 * Subscribe to the shared trip document and all public subcollections in real time.
 * Works for both unauthenticated family viewers (read-only) and authenticated Admins.
 */
export function subscribeToSharedTrip(cb: TripSubscriptionCallbacks): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const reportErr = (err: unknown, op: OperationType, path: string) => {
    cb.onError?.(err);
    try {
      handleFirestoreError(err, op, path);
    } catch {
      // Logged with structured FirestoreErrorInfo by handleFirestoreError
    }
  };

  unsubs.push(
    onSnapshot(
      tripRef(),
      (snap) => {
        if (!snap.exists()) {
          cb.onTripRoot(false);
          return;
        }
        const d = snap.data();
        cb.onTripRoot(true, {
          tripName: String(d.tripName || ''),
          startDate: String(d.startDate || ''),
          endDate: String(d.endDate || ''),
          location: String(d.location || ''),
          adultWeight: typeof d.adultWeight === 'number' ? d.adultWeight : 1,
          childWeight: typeof d.childWeight === 'number' ? d.childWeight : 0.25,
        });
      },
      (err) => reportErr(err, OperationType.GET, `trips/${TRIP_DOC_ID}`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(subCol('families'), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              order: typeof x.order === 'number' ? x.order : 999,
              family: {
                id: String(x.id || d.id),
                name: String(x.name || ''),
                adults: Number(x.adults) || 0,
                children: Number(x.children) || 0,
                hasRoom: Boolean(x.hasRoom),
                rooms: x.hasRoom ? Math.max(1, Number(x.rooms) || 1) : 0,
                color: String(x.color || '#0E7C86'),
                avatarText: String(x.avatarText || 'GD'),
              } as Family,
            };
          })
          .sort((a, b) => a.order - b.order || a.family.name.localeCompare(b.family.name, 'vi'))
          .map((x) => x.family);
        cb.onFamilies(list);
      },
      (err) => reportErr(err, OperationType.LIST, `trips/${TRIP_DOC_ID}/families`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(subCol('advances'), orderBy('dateTime', 'desc'), limit(500)),
      (snap) => {
        const list: Advance[] = snap.docs.map((d) => {
          const x = d.data();
          return {
            id: String(x.id || d.id),
            familyId: String(x.familyId || ''),
            amount: Number(x.amount) || 0,
            type: x.type === 'withdraw' ? 'withdraw' : 'advance',
            dateTime: String(x.dateTime || ''),
            note: String(x.note || ''),
          };
        });
        cb.onAdvances(list);
      },
      (err) => reportErr(err, OperationType.LIST, `trips/${TRIP_DOC_ID}/advances`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(subCol('expenses'), orderBy('dateTime', 'desc'), limit(500)),
      (snap) => {
        const list: Expense[] = snap.docs.map((d) => {
          const x = d.data();
          return {
            id: String(x.id || d.id),
            title: String(x.title || ''),
            quantity: Number(x.quantity) || 1,
            unitPrice: Number(x.unitPrice) || 0,
            category: x.category || 'other',
            familyId: String(x.familyId || ''),
            dateTime: String(x.dateTime || ''),
            note: String(x.note || ''),
            receiptImage: typeof x.receiptImage === 'string' ? x.receiptImage : undefined,
          };
        });
        cb.onExpenses(list);
      },
      (err) => reportErr(err, OperationType.LIST, `trips/${TRIP_DOC_ID}/expenses`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(subCol('itinerary'), limit(200)),
      (snap) => {
        const list: ItineraryItem[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: String(x.id || d.id),
              title: String(x.title || ''),
              startTime: String(x.startTime || ''),
              endTime: typeof x.endTime === 'string' ? x.endTime : undefined,
              location: String(x.location || ''),
              mapLink: typeof x.mapLink === 'string' ? x.mapLink : undefined,
              note: typeof x.note === 'string' ? x.note : undefined,
              stopType: x.stopType || 'stop',
            } as ItineraryItem;
          })
          .sort(compareItineraryItems);
        cb.onItinerary(list);
      },
      (err) => reportErr(err, OperationType.LIST, `trips/${TRIP_DOC_ID}/itinerary`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(subCol('qrAccounts'), limit(50)),
      (snap) => {
        const list: QrAccount[] = snap.docs.map((d) => {
          const x = d.data();
          return {
            id: String(x.id || d.id),
            label: String(x.label || ''),
            accountName: String(x.accountName || ''),
            bankCode: String(x.bankCode || ''),
            bankName: String(x.bankName || ''),
            accountNumber: String(x.accountNumber || ''),
            defaultAmount: typeof x.defaultAmount === 'number' ? x.defaultAmount : undefined,
            transferNote: String(x.transferNote || ''),
            customImage: typeof x.customImage === 'string' ? x.customImage : undefined,
            mode: x.mode === 'upload' ? 'upload' : 'vietqr',
            isDefault: Boolean(x.isDefault),
            isActive: Boolean(x.isActive),
          };
        });
        cb.onQrAccounts(list);
      },
      (err) => reportErr(err, OperationType.LIST, `trips/${TRIP_DOC_ID}/qrAccounts`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(subCol('settlements'), limit(100)),
      (snap) => {
        const map: Record<string, SettlementStatus> = {};
        snap.docs.forEach((d) => {
          const x = d.data();
          const famId = String(x.familyId || d.id);
          map[famId] = {
            settled: Boolean(x.settled),
            settledAt: typeof x.settledAt === 'string' ? x.settledAt : undefined,
            amount: typeof x.amount === 'number' ? x.amount : undefined,
          };
        });
        cb.onSettlements(map);
      },
      (err) => reportErr(err, OperationType.LIST, `trips/${TRIP_DOC_ID}/settlements`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(subCol('logs'), orderBy('timestamp', 'desc'), limit(200)),
      (snap) => {
        const list: AuditLog[] = snap.docs.map((d) => {
          const x = d.data();
          return {
            id: String(x.id || d.id),
            timestamp: String(x.timestamp || ''),
            action: x.action || 'edit',
            entity: x.entity || 'system',
            summary: String(x.summary || ''),
          };
        });
        cb.onLogs(list);
      },
      (err) => reportErr(err, OperationType.LIST, `trips/${TRIP_DOC_ID}/logs`)
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

/** Subscribe to admin-only private PIN config (call ONLY when authenticated as Admin). */
export function subscribeToPrivateConfig(
  onPin: (adminPin: string, hasCustomPin: boolean) => void
): Unsubscribe {
  const path = `trips/${TRIP_DOC_ID}/private/config`;
  return onSnapshot(
    subDoc('private', 'config'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      if (typeof d.adminPin === 'string' && PIN_RE.test(d.adminPin)) {
        onPin(d.adminPin, Boolean(d.hasCustomPin));
      }
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch {
        // Logged
      }
    }
  );
}

/* ==================== TARGETED ADMIN WRITE OPERATIONS ==================== */

export async function saveTripSettingsCloud(settings: TripSettings, log?: AuditLog) {
  const path = `trips/${TRIP_DOC_ID}`;
  try {
    const batch = writeBatch(db);
    batch.set(tripRef(), toTripPayload(settings));
    if (log) {
      const { id, payload } = toLogPayload(log);
      batch.set(subDoc('logs', id), payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function savePrivatePinCloud(
  adminPin: string,
  hasCustomPin: boolean,
  log?: AuditLog
) {
  const path = `trips/${TRIP_DOC_ID}/private/config`;
  try {
    const batch = writeBatch(db);
    batch.set(subDoc('private', 'config'), toPrivateConfigPayload(adminPin, hasCustomPin));
    if (log) {
      const { id, payload } = toLogPayload(log);
      batch.set(subDoc('logs', id), payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveFamilyCloud(family: Family, order?: number, log?: AuditLog) {
  const { id, payload } = toFamilyPayload(family, order);
  const path = `trips/${TRIP_DOC_ID}/families/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(subDoc('families', id), payload);
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFamilyCascadeCloud(
  familyId: string,
  advanceIds: string[],
  expenseIds: string[],
  log?: AuditLog
) {
  const path = `trips/${TRIP_DOC_ID}/families/${familyId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(subDoc('families', familyId));
    batch.delete(subDoc('settlements', familyId));
    advanceIds.forEach((id) => batch.delete(subDoc('advances', id)));
    expenseIds.forEach((id) => batch.delete(subDoc('expenses', id)));
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveAdvanceCloud(advance: Advance, log?: AuditLog) {
  const { id, payload } = toAdvancePayload(advance);
  const path = `trips/${TRIP_DOC_ID}/advances/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(subDoc('advances', id), payload);
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAdvanceCloud(advanceId: string, log?: AuditLog) {
  const path = `trips/${TRIP_DOC_ID}/advances/${advanceId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(subDoc('advances', advanceId));
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveExpenseCloud(
  expense: Expense,
  linkedAdvance?: Advance,
  log?: AuditLog
) {
  const { id, payload } = toExpensePayload(expense);
  const path = `trips/${TRIP_DOC_ID}/expenses/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(subDoc('expenses', id), payload);
    if (linkedAdvance) {
      const a = toAdvancePayload(linkedAdvance);
      batch.set(subDoc('advances', a.id), a.payload);
    }
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteExpenseCloud(expenseId: string, log?: AuditLog) {
  const path = `trips/${TRIP_DOC_ID}/expenses/${expenseId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(subDoc('expenses', expenseId));
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveItineraryCloud(item: ItineraryItem, log?: AuditLog) {
  const { id, payload } = toItineraryPayload(item);
  const path = `trips/${TRIP_DOC_ID}/itinerary/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(subDoc('itinerary', id), payload);
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteItineraryCloud(itemId: string, log?: AuditLog) {
  const path = `trips/${TRIP_DOC_ID}/itinerary/${itemId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(subDoc('itinerary', itemId));
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveQrAccountsCloud(
  accounts: QrAccount[],
  deletedIds: string[] = [],
  log?: AuditLog
) {
  const path = `trips/${TRIP_DOC_ID}/qrAccounts`;
  try {
    const batch = writeBatch(db);
    accounts.forEach((acc) => {
      const { id, payload } = toQrPayload(acc);
      batch.set(subDoc('qrAccounts', id), payload);
    });
    deletedIds.forEach((id) => batch.delete(subDoc('qrAccounts', id)));
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveSettlementCloud(
  familyId: string,
  status: SettlementStatus,
  log?: AuditLog
) {
  const { id, payload } = toSettlementPayload(familyId, status);
  const path = `trips/${TRIP_DOC_ID}/settlements/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(subDoc('settlements', id), payload);
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function appendLogCloud(log: AuditLog) {
  const { id, payload } = toLogPayload(log);
  const path = `trips/${TRIP_DOC_ID}/logs/${id}`;
  try {
    await setDoc(subDoc('logs', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Full cloud replacement (used for initial one-time seeding, restore sample, clear all, undo delete, or uploading local browser data).
 * Batches operations safely in chunks under Firestore's 500-op limit.
 */
export async function replaceFullTripCloud(nextState: AppState, clearExisting = false) {
  const path = `trips/${TRIP_DOC_ID}`;
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    if (clearExisting) {
      const subNames = [
        'families',
        'advances',
        'expenses',
        'itinerary',
        'qrAccounts',
        'settlements',
        'logs',
      ];
      for (const name of subNames) {
        const snap = await getDocs(query(subCol(name), limit(500)));
        snap.docs.forEach((d) => {
          ops.push((b) => b.delete(d.ref));
        });
      }
    }

    ops.push((b) => b.set(tripRef(), toTripPayload(nextState.settings)));
    ops.push((b) =>
      b.set(
        subDoc('private', 'config'),
        toPrivateConfigPayload(nextState.settings.adminPin, nextState.settings.hasCustomPin)
      )
    );

    nextState.families.forEach((f, idx) => {
      const { id, payload } = toFamilyPayload(f, idx);
      ops.push((b) => b.set(subDoc('families', id), payload));
    });
    nextState.advances.forEach((a) => {
      const { id, payload } = toAdvancePayload(a);
      ops.push((b) => b.set(subDoc('advances', id), payload));
    });
    nextState.expenses.forEach((e) => {
      const { id, payload } = toExpensePayload(e);
      ops.push((b) => b.set(subDoc('expenses', id), payload));
    });
    (nextState.itinerary || []).forEach((it) => {
      const { id, payload } = toItineraryPayload(it);
      ops.push((b) => b.set(subDoc('itinerary', id), payload));
    });
    nextState.qrAccounts.forEach((qr) => {
      const { id, payload } = toQrPayload(qr);
      ops.push((b) => b.set(subDoc('qrAccounts', id), payload));
    });
    Object.entries(nextState.settlements || {}).forEach(([famId, st]) => {
      const { id, payload } = toSettlementPayload(famId, st);
      ops.push((b) => b.set(subDoc('settlements', id), payload));
    });
    (nextState.logs || []).slice(0, 150).forEach((log) => {
      const { id, payload } = toLogPayload(log);
      ops.push((b) => b.set(subDoc('logs', id), payload));
    });

    const CHUNK = 400;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = writeBatch(db);
      ops.slice(i, i + CHUNK).forEach((fn) => fn(batch));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function replaceItineraryOnlyCloud(items: ItineraryItem[], log?: AuditLog) {
  const path = `trips/${TRIP_DOC_ID}/itinerary`;
  try {
    const snap = await getDocs(query(subCol('itinerary'), limit(200)));
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    items.forEach((item) => {
      const { id, payload } = toItineraryPayload(item);
      batch.set(subDoc('itinerary', id), payload);
    });
    if (log) {
      const l = toLogPayload(log);
      batch.set(subDoc('logs', l.id), l.payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSingleDocCloud(subCollection: string, docId: string) {
  const path = `trips/${TRIP_DOC_ID}/${subCollection}/${docId}`;
  try {
    await deleteDoc(subDoc(subCollection, docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/* ==================== CHANGE REQUESTS (USER PROPOSALS → ADMIN APPROVAL) ==================== */

function toFamilySnapshot(family: Family) {
  const id = sanitizeId(family.id, 'fam');
  return {
    id,
    name: clampStr(family.name, 120) || 'Gia đình',
    adults: Math.max(0, Math.min(50, Math.round(Number(family.adults) || 0))),
    children: Math.max(0, Math.min(50, Math.round(Number(family.children) || 0))),
    hasRoom: Boolean(family.hasRoom),
    rooms: family.hasRoom
      ? Math.max(1, Math.min(50, Math.round(Number(family.rooms) || 1)))
      : 0,
    color: clampStr(family.color, 24) || '#0E7C86',
    avatarText: clampStr(family.avatarText, 6) || 'GD',
  };
}

function toItinerarySnapshot(item: ItineraryItem) {
  const id = sanitizeId(item.id, 'iti');
  const validStop = ['start', 'stop', 'end'].includes(item.stopType) ? item.stopType : 'stop';
  const snap: Record<string, unknown> = {
    id,
    title: clampStr(item.title, 160) || 'Chặng',
    startTime: clampStr(item.startTime, 40),
    location: clampStr(item.location, 200) || 'Đang cập nhật',
    stopType: validStop,
  };
  const endTime = clampStr(item.endTime, 40);
  if (endTime) snap.endTime = endTime;
  const mapLink = clampStr(item.mapLink, 500);
  if (mapLink) snap.mapLink = mapLink;
  const note = clampStr(item.note, 400);
  if (note) snap.note = note;
  return snap;
}

/** Public drop-box submission: creates a strictly validated 'pending' change request. */
export async function submitChangeRequestCloud(request: ChangeRequest) {
  const id = sanitizeId(request.id, 'req');
  const targetId = sanitizeId(
    request.targetId,
    request.entity === 'family' ? 'fam' : 'iti'
  );
  const path = `trips/${TRIP_DOC_ID}/changeRequests/${id}`;

  const payload: Record<string, unknown> = {
    id,
    entity: request.entity === 'itinerary' ? 'itinerary' : 'family',
    action: ['add', 'edit', 'delete'].includes(request.action) ? request.action : 'edit',
    targetId,
    submittedBy: clampStr(request.submittedBy, 120) || 'Thành viên nhóm',
    status: 'pending',
    createdAt: clampStr(request.createdAt, 40) || new Date().toISOString(),
    updatedAt: serverTimestamp(),
  };

  const requestNote = clampStr(request.requestNote, 400);
  if (requestNote) payload.requestNote = requestNote;

  if (payload.entity === 'family') {
    if (payload.action !== 'delete' && request.familyPayload) {
      payload.familyPayload = toFamilySnapshot({ ...request.familyPayload, id: targetId });
    }
    if (request.previousFamily) {
      payload.previousFamily = toFamilySnapshot(request.previousFamily);
    }
  } else {
    if (payload.action !== 'delete' && request.itineraryPayload) {
      payload.itineraryPayload = toItinerarySnapshot({
        ...request.itineraryPayload,
        id: targetId,
      });
    }
    if (request.previousItinerary) {
      payload.previousItinerary = toItinerarySnapshot(request.previousItinerary);
    }
  }

  try {
    await setDoc(subDoc('changeRequests', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/** Admin-only real-time listener for all family & itinerary change requests. */
export function subscribeToChangeRequests(
  onRequests: (requests: ChangeRequest[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const path = `trips/${TRIP_DOC_ID}/changeRequests`;
  return onSnapshot(
    query(subCol('changeRequests'), orderBy('createdAt', 'desc'), limit(200)),
    (snap) => {
      const list: ChangeRequest[] = snap.docs.map((d) => {
        const x = d.data();
        const parseFam = (m: unknown): Family | undefined => {
          if (!m || typeof m !== 'object') return undefined;
          const f = m as Record<string, unknown>;
          return {
            id: String(f.id || ''),
            name: String(f.name || ''),
            adults: Number(f.adults) || 0,
            children: Number(f.children) || 0,
            hasRoom: Boolean(f.hasRoom),
            rooms: f.hasRoom ? Math.max(1, Number(f.rooms) || 1) : 0,
            color: String(f.color || '#0E7C86'),
            avatarText: String(f.avatarText || 'GD'),
          };
        };
        const parseIti = (m: unknown): ItineraryItem | undefined => {
          if (!m || typeof m !== 'object') return undefined;
          const it = m as Record<string, unknown>;
          return {
            id: String(it.id || ''),
            title: String(it.title || ''),
            startTime: String(it.startTime || ''),
            endTime: typeof it.endTime === 'string' ? it.endTime : undefined,
            location: String(it.location || ''),
            mapLink: typeof it.mapLink === 'string' ? it.mapLink : undefined,
            note: typeof it.note === 'string' ? it.note : undefined,
            stopType: (it.stopType as ItineraryItem['stopType']) || 'stop',
          };
        };
        return {
          id: String(x.id || d.id),
          entity: x.entity === 'itinerary' ? 'itinerary' : 'family',
          action:
            x.action === 'add' || x.action === 'delete' || x.action === 'edit'
              ? x.action
              : 'edit',
          targetId: String(x.targetId || ''),
          submittedBy: String(x.submittedBy || 'Thành viên nhóm'),
          requestNote: typeof x.requestNote === 'string' ? x.requestNote : undefined,
          familyPayload: parseFam(x.familyPayload),
          previousFamily: parseFam(x.previousFamily),
          itineraryPayload: parseIti(x.itineraryPayload),
          previousItinerary: parseIti(x.previousItinerary),
          status:
            x.status === 'approved' || x.status === 'rejected' ? x.status : 'pending',
          createdAt: String(x.createdAt || ''),
          reviewedAt: typeof x.reviewedAt === 'string' ? x.reviewedAt : undefined,
          reviewedBy: typeof x.reviewedBy === 'string' ? x.reviewedBy : undefined,
          rejectReason: typeof x.rejectReason === 'string' ? x.rejectReason : undefined,
        };
      });
      onRequests(list);
    },
    (err) => {
      onError?.(err);
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch {
        // Logged
      }
    }
  );
}

/** Atomically applies an approved request's full payload to Firestore & marks request approved. */
export async function approveChangeRequestCloud(
  request: ChangeRequest,
  options: {
    reviewedBy: string;
    familyOrder?: number;
    cascadeAdvanceIds?: string[];
    cascadeExpenseIds?: string[];
    log: AuditLog;
  }
) {
  const path = `trips/${TRIP_DOC_ID}/changeRequests/${request.id}`;
  try {
    const batch = writeBatch(db);

    if (request.entity === 'family') {
      if (request.action === 'delete') {
        const famId = sanitizeId(request.targetId, 'fam');
        batch.delete(subDoc('families', famId));
        batch.delete(subDoc('settlements', famId));
        (options.cascadeAdvanceIds || []).forEach((id) =>
          batch.delete(subDoc('advances', id))
        );
        (options.cascadeExpenseIds || []).forEach((id) =>
          batch.delete(subDoc('expenses', id))
        );
      } else if (request.familyPayload) {
        const { id, payload } = toFamilyPayload(
          { ...request.familyPayload, id: request.targetId },
          options.familyOrder
        );
        batch.set(subDoc('families', id), payload);
      }
    } else if (request.entity === 'itinerary') {
      if (request.action === 'delete') {
        const itiId = sanitizeId(request.targetId, 'iti');
        batch.delete(subDoc('itinerary', itiId));
      } else if (request.itineraryPayload) {
        const { id, payload } = toItineraryPayload({
          ...request.itineraryPayload,
          id: request.targetId,
        });
        batch.set(subDoc('itinerary', id), payload);
      }
    }

    batch.update(subDoc('changeRequests', request.id), {
      status: 'approved',
      reviewedAt: new Date().toISOString(),
      reviewedBy: clampStr(options.reviewedBy, 160) || 'Admin',
      updatedAt: serverTimestamp(),
    });

    const logEntry = toLogPayload(options.log);
    batch.set(subDoc('logs', logEntry.id), logEntry.payload);

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function rejectChangeRequestCloud(
  requestId: string,
  reviewedBy: string,
  rejectReason?: string
) {
  const path = `trips/${TRIP_DOC_ID}/changeRequests/${requestId}`;
  try {
    const updates: Record<string, unknown> = {
      status: 'rejected',
      reviewedAt: new Date().toISOString(),
      reviewedBy: clampStr(reviewedBy, 160) || 'Admin',
      updatedAt: serverTimestamp(),
    };
    const reason = clampStr(rejectReason, 300);
    if (reason) updates.rejectReason = reason;
    await updateDoc(subDoc('changeRequests', requestId), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteChangeRequestCloud(requestId: string) {
  const path = `trips/${TRIP_DOC_ID}/changeRequests/${requestId}`;
  try {
    await deleteDoc(subDoc('changeRequests', requestId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearReviewedChangeRequestsCloud(requestIds: string[]) {
  if (requestIds.length === 0) return;
  const path = `trips/${TRIP_DOC_ID}/changeRequests`;
  try {
    const batch = writeBatch(db);
    requestIds.slice(0, 400).forEach((id) =>
      batch.delete(subDoc('changeRequests', id))
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
