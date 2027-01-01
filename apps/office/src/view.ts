import { create } from "zustand";

interface View {
  /** The office you are in. */
  officeId: string | null;
  /** Whose file is open. */
  personId: string | null;
  /** You are about to give somebody new something to do. */
  isHiring: boolean;
}

/** What you are looking at. */
export const useView = create<View>(() => ({
  officeId: null,
  personId: null,
  isHiring: false,
}));

export const openFile = (personId: string | null) =>
  useView.setState({ personId, isHiring: false });
export const startHiring = () => useView.setState({ personId: null, isHiring: true });
export const visitOffice = (officeId: string) => useView.setState({ officeId, personId: null });
