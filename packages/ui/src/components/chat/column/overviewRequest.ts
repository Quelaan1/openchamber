import { create } from 'zustand';

export const useOverviewRequest = create<{ sessionId: string | null }>(() => ({ sessionId: null }));

export const requestOverview = (sessionId: string): void => useOverviewRequest.setState({ sessionId });

export const takeOverviewRequest = (sessionId: string): boolean => {
  if (useOverviewRequest.getState().sessionId !== sessionId) return false;
  useOverviewRequest.setState({ sessionId: null });
  return true;
};
