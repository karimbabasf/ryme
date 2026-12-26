import { pick } from "../shell";
import { Icon, type IconName } from "./Icon";

/** A card with one switch. What it does while it is on, or off, stands right under its name. */
export function SwitchCard({ title, icon, note, isOn, turn, id }: { title: string; icon: IconName; note: string; isOn: boolean; turn: (isOn: boolean) => void; id: string }) {
  return (
    <label className="card switch-card" data-enter="fade" data-enter-wait={60} data-leave="">
      <span className="row-mark">
        <Icon name={icon} size={20} />
      </span>
      <span className="row-words">
        {title}
        <span className="row-note">{note}</span>
      </span>
      <input type="checkbox" role="switch" className="switch" checked={isOn} data-testid={id} onChange={(event) => (pick(), turn(event.target.checked))} />
    </label>
  );
}
