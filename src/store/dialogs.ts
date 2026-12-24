import { create } from 'zustand'

export type Dialog = 'export' | 'projects' | 'keys' | 'record' | 'settings' | 'transcribe'
export const useDialogs = create<{ open?: Dialog }>(() => ({}))
export const openDialog = (open?: Dialog) => useDialogs.setState({ open })
