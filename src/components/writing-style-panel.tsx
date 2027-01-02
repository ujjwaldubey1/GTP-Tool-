"use client";

import { useState } from "react";
import { deleteVoiceExampleAction, syncVoiceExamplesAction, updateVoiceSettingsAction } from "@/app/actions";
import { pill, TONE } from "@/components/approval-queue";
import { Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CTA_STYLES, STYLE_PRESETS, type CtaStyle, type StylePreset } from "@/lib/domain/constants";
import { STYLE_PRESET_DEFS, type WorkspaceVoiceSettings } from "@/lib/drafting/styles";
import type { VoiceExample } from "@/lib/drafting/voice-learning";
import { cn } from "@/lib/utils";

function splitRules(value: string): string[] {
  return [...new Set(value.split(/\n+/).map((line) => line.trim()).filter(Boolean))];
}

export function WritingStylePanel({ voice, examples }: { voice: WorkspaceVoiceSettings; examples: VoiceExample[] }) {
  const [preset, setPreset] = useState<StylePreset>(voice.activePreset);
  const [cta, setCta] = useState<CtaStyle>(voice.ctaStyle);
  const [lowercase, setLowercase] = useState(voice.lowercaseSubject);
  const [noBang, setNoBang] = useState(voice.noExclamationMarks);
  const [maxWords, setMaxWords] = useState(String(voice.maxWords));
  const [maxSentences, setMaxSentences] = useState(String(voice.maxSentences));
  const [directives, setDirectives] = useState(voice.customDirectives.join("\n"));
  const [banned, setBanned] = useState(voice.extraBannedPhrases.join("\n"));
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function save() {
    setBusy("save");
    setMessage(null);
    const result = await updateVoiceSettingsAction({
      activePreset: preset,
      ctaStyle: cta,
      lowercaseSubject: lowercase,
      noExclamationMarks: noBang,
      maxWords: Number(maxWords),
      maxSentences: Number(maxSentences),
      customDirectives: splitRules(directives),
      extraBannedPhrases: splitRules(banned),
    });
    setBusy(null);
    setMessage(result.ok ? "Writing style saved." : result.error);
  }

  async function sync() {
    setBusy("sync");
    setMessage(null);
    const result = await syncVoiceExamplesAction();
    setBusy(null);
    setMessage(result.ok ? result.message : result.error);
  }

  async function remove(id: number) {
    setBusy(`del-${id}`);
    const result = await deleteVoiceExampleAction(id);
    setBusy(null);
    setMessage(result.ok ? "Example deleted." : result.error);
  }

  return (
    <Panel title="Writing Style">
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Style preset">
          {STYLE_PRESETS.map((id) => (
            <Button key={id} size="sm" variant={preset === id ? "secondary" : "ghost"} aria-pressed={preset === id} onClick={() => { setPreset(id); if (id === "short_punchy") setMaxWords("40"); }}>
              {STYLE_PRESET_DEFS[id].label}
            </Button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">{STYLE_PRESET_DEFS[preset].prompt}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="grid gap-1.5">
            <Label htmlFor="cta-style" className="text-xs">CTA style</Label>
            <select id="cta-style" value={cta} onChange={(e) => setCta(e.target.value as CtaStyle)} className="h-8 rounded-md border bg-background px-2 text-xs">
              {CTA_STYLES.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="max-words" className="text-xs">Max words (≤ 75)</Label>
            <Input id="max-words" inputMode="numeric" value={maxWords} onChange={(e) => setMaxWords(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="max-sentences" className="text-xs">Max sentences (≤ 4)</Label>
            <Input id="max-sentences" inputMode="numeric" value={maxSentences} onChange={(e) => setMaxSentences(e.target.value)} />
          </div>
          <div className="grid gap-2 pt-5 text-xs">
            <label className="flex items-center gap-2"><input type="checkbox" checked={lowercase} onChange={(e) => setLowercase(e.target.checked)} /> Lowercase subject</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={noBang} onChange={(e) => setNoBang(e.target.checked)} /> No exclamation marks</label>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="directives" className="text-xs">Custom directives</Label>
            <Textarea id="directives" rows={3} value={directives} onChange={(e) => setDirectives(e.target.value)} placeholder="One rule per line" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="banned" className="text-xs">Extra banned phrases</Label>
            <Textarea id="banned" rows={3} value={banned} onChange={(e) => setBanned(e.target.value)} placeholder="One phrase per line" />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy !== null} onClick={save}>{busy === "save" ? "Saving…" : "Save style"}</Button>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={sync}>{busy === "sync" ? "Syncing…" : "Sync to voice.md"}</Button>
        </div>
        {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
        <div className="grid gap-2">
          <p className="text-xs font-medium">Winning / Rejected examples ({examples.length})</p>
          {examples.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">Save examples from the Approval Queue or Sent & Replies.</p>
          ) : (
            <ul className="grid gap-2">
              {examples.map((example) => (
                <li key={example.id} className="rounded-md border px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={cn(pill, example.kind === "winning" ? TONE.green : TONE.amber)}>{example.kind}</span>
                    <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => remove(example.id)}>Delete</Button>
                  </div>
                  <p className="mt-1 font-medium">{example.subject}</p>
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{example.body}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{example.reason}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}
