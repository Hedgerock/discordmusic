import { createContext } from "react";

// A failed event stream alone does not imply that other API reads are down.
export const BackendOffline = createContext(false);
