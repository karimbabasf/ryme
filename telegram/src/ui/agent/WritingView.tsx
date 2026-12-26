import { memo, type ReactNode } from "react";
import { useStore } from "../store";
import type { Run } from "./markdown";
import type { Birth, TextBlock, Writing } from "./writing";

/** The agent's words: paragraphs, lists, headings, tables and code, in the app's own type. Loads nothing from outside, and nothing in it can be tapped. */
export const WritingView = memo(function WritingView({ writing }: { writing: Writing }) {
  const blocks = useStore(writing, (s) => s.blocks);
  return (
    <div className="agent-words" data-testid="answer">
      {blocks.map((block) => <Block key={block.id} block={block} />)}
    </div>
  );
});

/** A word touches the last of these only. */
const Block = memo(function Block({ block }: { block: TextBlock }) {
  const { look, runs, births } = useStore(block, (s) => s), style = block.gap > 0 ? { marginTop: block.gap } : undefined;
  switch (look.kind) {
    case "words": return <p style={style}><Runs runs={runs} births={births} /></p>;
    case "heading": return <h2 className="agent-heading" style={style}><Runs runs={runs} births={births} /></h2>;
    case "item":
      return (
        <p className="agent-item" style={style}>
          <span className="agent-bullet">{look.mark}</span>
          <span><Runs runs={runs} births={births} /></span>
        </p>
      );
    // Drags sideways on its own. The page's swipe waits for it.
    case "code": return <pre className="agent-code" style={style} data-pulls="" data-testid="code"><Runs runs={runs} births={births} /></pre>;
    case "table":
      return (
        <div className="agent-table" style={style} data-sideways="">
          <table>
            <tbody>
              {look.rows.map((cells, row) => (
                <tr key={row} className="trade">{cells.map((cell, column) => (row === 0 ? <th key={column} scope="col"><Runs runs={cell} births={none} /></th> : <td key={column}><Runs runs={cell} births={none} /></td>))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
});

const none: readonly Birth[] = [];
const dress = ({ isStrong, isEm, isCode, isGone }: Run, text: ReactNode, key: string): ReactNode => {
  let dressed = text;
  if (isCode) dressed = <code>{dressed}</code>;
  if (isGone) dressed = <s>{dressed}</s>;
  if (isEm) dressed = <em>{dressed}</em>;
  if (isStrong) dressed = <strong>{dressed}</strong>;
  return dressed === text ? text : <span key={key}>{dressed}</span>;
};

/** Words that just came fade in, each lot in a span of its own for as long as that takes. All that is older is plain text. */
function Runs({ runs, births }: { runs: readonly Run[]; births: readonly Birth[] }): ReactNode {
  if (births.length === 0) return runs.map((run, i) => dress(run, run.text, `${i}`));
  const starts = births.map(({ start }) => start), old: ReactNode[] = [], young = starts.map((): ReactNode[] => []);
  let at = 0;
  runs.forEach((run, i) => {
    const end = at + run.text.length;
    for (let from = at; from < end; ) {
      const lot = starts.findLastIndex((start) => start <= from), to = Math.min(end, starts[lot + 1] ?? end);
      (young[lot] ?? old).push(dress(run, run.text.slice(from - at, to - at), `${i}-${from}`));
      from = to;
    }
    at = end;
  });
  return [...old, ...young.map((parts, i) => <span key={`born-${starts[i]}`} className="agent-born">{parts}</span>)];
}
