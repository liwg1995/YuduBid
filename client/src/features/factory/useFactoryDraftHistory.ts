import { useReducer, type SetStateAction } from 'react';

interface Frame<T> {
  value: T;
  selection: string;
}

interface DraftHistory<T> {
  value: T;
  past: Frame<T>[];
  future: Frame<T>[];
  group?: string;
  editedAt?: number;
  selection?: string;
}

type HistoryAction<T> =
  | { type: 'edit'; update: SetStateAction<T>; selection: string; group?: string; at: number }
  | { type: 'undo' | 'redo'; selection: string };

export function reduceDraftHistory<T>(state: DraftHistory<T>, action: HistoryAction<T>): DraftHistory<T> {
  if (action.type === 'edit') {
    const value = typeof action.update === 'function'
      ? (action.update as (previous: T) => T)(state.value) : action.update;
    if (JSON.stringify(value) === JSON.stringify(state.value)) return state;
    const grouped = action.group && action.group === state.group && !state.future.length
      && action.at - (state.editedAt || 0) < 800;
    return {
      value, past: grouped ? state.past : [...state.past.slice(-99), { value: state.value, selection: action.selection }],
      future: [], group: action.group, editedAt: action.at,
    };
  }
  const stack = action.type === 'undo' ? state.past : state.future;
  const target = stack.at(-1);
  if (!target) return state;
  const current = { value: state.value, selection: action.selection };
  return action.type === 'undo'
    ? { value: target.value, past: state.past.slice(0, -1), future: [...state.future, current], selection: target.selection }
    : { value: target.value, past: [...state.past, current], future: state.future.slice(0, -1), selection: target.selection };
}

export function useFactoryDraftHistory<T>(initial: T, selection: string) {
  const [history, dispatch] = useReducer(reduceDraftHistory<T>, { value: initial, past: [], future: [] });
  return {
    draft: history.value,
    restoredSelection: history.selection,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    setDraft: (update: SetStateAction<T>, group?: string) => dispatch({ type: 'edit', update, selection, group, at: Date.now() }),
    undo: () => dispatch({ type: 'undo', selection }),
    redo: () => dispatch({ type: 'redo', selection }),
  };
}
