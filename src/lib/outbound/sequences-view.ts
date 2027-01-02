import type { Repository, Sequence, SequenceStep } from "../db";
import type { SendSettings } from "../db/sequences";
import { isLiveSendEnabled } from "./providers";

export type SequenceRow = Sequence & {
  contact: string;
  company: string;
  email: string;
  steps: SequenceStep[];
};

export type SequencesView = {
  sequences: SequenceRow[];
  settings: SendSettings;
  liveSend: boolean;
};

export function loadSequencesView(repo: Repository, demo: boolean): SequencesView {
  const people = new Map(repo.listPeople().map((person) => [person.id, person]));
  const accounts = new Map(repo.listAccounts().map((account) => [account.id, account]));
  const steps = repo.listSequenceSteps();
  return {
    sequences: repo.listSequences().map((sequence) => {
      const person = people.get(sequence.personId);
      const account = accounts.get(sequence.accountId);
      return {
        ...sequence,
        contact: person?.name ?? `person ${sequence.personId}`,
        company: account?.name ?? `account ${sequence.accountId}`,
        email: person?.email ?? "",
        steps: steps.filter((step) => step.sequenceId === sequence.id),
      };
    }),
    settings: repo.getWorkspaceSendSettings(),
    liveSend: !demo && isLiveSendEnabled(),
  };
}
