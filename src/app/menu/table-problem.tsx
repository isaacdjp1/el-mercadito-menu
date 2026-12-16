"use client";
import { useLang } from "@/lib/client/use-lang";
import { Wordmark } from "@/components/ui";

export function TableProblem({ kind, tableName }: { kind: "unknown" | "inactive"; tableName?: string }) {
  const { t, lang, setLang } = useLang();
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-8">
      <div className="flex items-center justify-between">
        <Wordmark className="text-lg" />
        <button className="btn-ghost btn-sm" onClick={() => setLang(lang === "en" ? "es" : "en")}>
          {lang === "en" ? "ES" : "EN"}
        </button>
      </div>
      <div className="my-auto text-center">
        <div className="mx-auto mb-6 grid size-16 place-items-center rounded-full bg-paper text-3xl">🌿</div>
        {tableName && <p className="eyebrow mb-2">{tableName}</p>}
        <h1 className="font-display text-3xl font-medium">{kind === "unknown" ? t.tableUnknown : t.tableInactive}</h1>
        <p className="mt-3 text-ink-3">{kind === "unknown" ? t.tableUnknownHelp : t.tableInactiveHelp}</p>
      </div>
    </main>
  );
}
