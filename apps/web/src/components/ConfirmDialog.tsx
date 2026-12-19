import * as React from "react";
import { AlertDialog as A } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form-controls";

export interface ConfirmOptions {
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  /** Require typing this word before confirming. */
  typeToConfirm?: string;
}

type Resolver = (ok: boolean) => void;
const ConfirmContext = React.createContext<(o: ConfirmOptions) => Promise<boolean>>(async () => false);

/** `const confirm = useConfirm(); if (await confirm({...})) ...` */
export function useConfirm() {
  return React.useContext(ConfirmContext);
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<(ConfirmOptions & { resolve: Resolver }) | null>(null);
  const [typed, setTyped] = React.useState("");
  const confirm = React.useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => {
    setTyped("");
    setState({ ...o, resolve });
  }), []);
  const close = (ok: boolean) => {
    state?.resolve(ok);
    setState(null);
  };
  const blocked = Boolean(state?.typeToConfirm && typed.trim() !== state.typeToConfirm);
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <A.Root open={state !== null} onOpenChange={(o) => !o && close(false)}>
        <A.Portal>
          <A.Overlay className="fixed inset-0 z-50 bg-black/30 data-[state=open]:animate-fade-in" />
          <A.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-surface p-6 shadow-xl data-[state=open]:animate-slide-up">
            <A.Title className="text-base font-semibold tracking-tight">{state?.title}</A.Title>
            {state?.body && <A.Description asChild><div className="mt-2 text-sm text-muted-foreground">{state.body}</div></A.Description>}
            {state?.typeToConfirm && (
              <div className="mt-4 grid gap-1.5">
                <label htmlFor="confirm-type" className="text-[13px]">
                  Type <span className="font-mono font-semibold">{state.typeToConfirm}</span> to confirm
                </label>
                <Input id="confirm-type" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
              </div>
            )}
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <A.Cancel asChild>
                <Button variant="secondary">Cancel</Button>
              </A.Cancel>
              <A.Action asChild>
                <Button variant={state?.destructive ? "danger" : "primary"} disabled={blocked} onClick={(e) => { e.preventDefault(); if (!blocked) close(true); }}>
                  {state?.confirmLabel ?? "Confirm"}
                </Button>
              </A.Action>
            </div>
          </A.Content>
        </A.Portal>
      </A.Root>
    </ConfirmContext.Provider>
  );
}
