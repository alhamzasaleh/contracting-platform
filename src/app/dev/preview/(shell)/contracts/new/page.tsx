import { ContractEditor } from "@/components/contracts/contract-views";
import { SAMPLE_CONTRACT_DRAFT } from "../../../sample-contracts";
import { SAMPLE_SCHEDULE } from "../../../sample-schedule";

/** Both teams booked from today for two weeks, so the editor's default start (in 3 days) clashes and the earliest free start is suggested — whatever today is. */
const day = (offset: number) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

export default function P() {
  const entries = [
    ...SAMPLE_SCHEDULE.entries,
    ...SAMPLE_SCHEDULE.teams.map((t, i) => ({ id: `now${i}`, team_id: t.id, contract_id: "k0", kind: "work" as const, title: null, notes: null, start: day(0), end: day(13) })),
  ];
  return <ContractEditor draft={SAMPLE_CONTRACT_DRAFT} base="/dev/preview" busy={{ teams: SAMPLE_SCHEDULE.teams, entries }} />;
}
