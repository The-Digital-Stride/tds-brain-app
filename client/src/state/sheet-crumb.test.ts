// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sheetCrumb, useSheetCrumb } from './sheet-crumb.ts';

afterEach(() => {
  cleanup();
  sheetCrumb.set(null);
});

describe('sheet crumb', () => {
  it('starts empty and holds what a page registers', () => {
    expect(sheetCrumb.get()).toBeNull();
    const onLead = vi.fn();
    sheetCrumb.set({ lead: 'Projects', title: 'Site rebuild', onLead });
    expect(sheetCrumb.get()?.title).toBe('Site rebuild');
  });

  it('tells a hook when it is set and when it is cleared', () => {
    const { result } = renderHook(() => useSheetCrumb());
    expect(result.current).toBeNull();
    act(() => sheetCrumb.set({ lead: 'Projects', title: 'A', onLead: () => {} }));
    expect(result.current?.lead).toBe('Projects');
    act(() => sheetCrumb.set(null));
    expect(result.current).toBeNull();
  });

  it('does not notify for an identical crumb', () => {
    const onLead = () => {};
    sheetCrumb.set({ lead: 'Projects', title: 'A', onLead });
    const seen = vi.fn();
    const off = sheetCrumb.subscribe(seen);
    sheetCrumb.set({ lead: 'Projects', title: 'A', onLead });
    expect(seen).not.toHaveBeenCalled();
    sheetCrumb.set({ lead: 'Projects', title: 'B', onLead });
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });
});
