"use client";
import * as React from "react";

/**
 * A client page opened with a link for someone else — «this project only» (his engineer, an agent):
 * the page is for reading; nothing that answers for the client is shown (the server refuses it too).
 */
export const PortalReadOnly = React.createContext(false);
export const usePortalReadOnly = () => React.useContext(PortalReadOnly);
