import { create } from 'zustand';

type OverviewRequest = { openFor: string | null; showFor: string | null };

export const useOverviewRequest = create<OverviewRequest>(() => ({ openFor: null, showFor: null }));

export const requestOverview = (sessionId: string): void => useOverviewRequest.setState({ openFor: sessionId, showFor: sessionId });

export const takeOverviewRequest = (step: keyof OverviewRequest, sessionId: string): boolean => {
  if (useOverviewRequest.getState()[step] !== sessionId) return false;
  useOverviewRequest.setState({ [step]: null });
  return true;
};
