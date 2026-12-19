import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema } from "@reels/shared";
import type { z } from "zod";
import * as React from "react";
import { api, errorMessage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form-controls";
import { CircleAlert } from "@/components/icons";

type FormValues = z.infer<typeof loginSchema>;

export function LoginPage({ onLoggedIn }: { onLoggedIn: (m: { email: string; csrfToken: string }) => void }) {
  const [error, setError] = React.useState<string | null>(null);
  const form = useForm<FormValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      onLoggedIn(await api("/auth/login", { method: "POST", body: values }));
    } catch (err) {
      setError(errorMessage(err));
    }
  });

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm animate-slide-up">
        <div className="mb-8 flex items-center gap-2.5">
          <div className="brand-gradient grid size-9 place-items-center rounded-lg text-white shadow-sm">
            <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10-6.5z" /></svg>
          </div>
          <div>
            <p className="text-[15px] font-semibold tracking-tight">Reels Scheduler</p>
            <p className="text-xs text-muted-foreground">Your personal publishing autopilot</p>
          </div>
        </div>
        <form onSubmit={onSubmit} className="grid gap-4 rounded-xl border bg-surface p-6 shadow-sm" noValidate>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Sign in</h1>
            <p className="mt-1 text-sm text-muted-foreground">Use the owner email and password configured for this app.</p>
          </div>
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              {error}
            </div>
          )}
          <Field label="Email" htmlFor="email" error={form.formState.errors.email?.message}>
            <Input id="email" type="email" autoComplete="username" autoFocus {...form.register("email")} aria-invalid={!!form.formState.errors.email} />
          </Field>
          <Field label="Password" htmlFor="password" error={form.formState.errors.password?.message}>
            <Input id="password" type="password" autoComplete="current-password" {...form.register("password")} aria-invalid={!!form.formState.errors.password} />
          </Field>
          <Button type="submit" variant="primary" loading={form.formState.isSubmitting} className="mt-1">
            Sign in
          </Button>
        </form>
      </div>
    </main>
  );
}
