import { create } from "zustand";

interface View {
  /** The office you are in. */
  officeId: string | null;
  /** Whose file is open. */
  personId: string | null;
}

/** What you are looking at. */
export const useView = create<View>(() => ({
  officeId: null,
  personId: null,
}));

export const openFile = (personId: string | null) => useView.setState({ personId });
export const visitOffice = (officeId: string) => useView.setState({ officeId, personId: null });
