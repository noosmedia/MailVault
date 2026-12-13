import { splitMatches } from '../highlight'

export function Highlight({ text, re }: { text: string; re: RegExp | null }): React.JSX.Element {
  if (!re) return <>{text}</>
  return <>{splitMatches(text, re).map((p, i) => (p.hit ? <mark key={i} className="hl">{p.t}</mark> : p.t))}</>
}
