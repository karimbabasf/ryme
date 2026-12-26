import type { Network } from "../../wallet";
import { t } from "../i18n";
import { NetworkMark } from "./NetworkMark";

/** Asked, never guessed: money on the wrong network is lost. */
export function Networks({ question, networks, choose, names = false, help, isPaused = () => false }: { question: string; help?: string; networks: Network[]; choose: (network: Network) => void; names?: boolean; isPaused?: (network: Network) => boolean }) {
  return (
    <div className="networks" data-enter="rise" data-leave="quick">
      <p className="networks-question">{question}</p>
      {help && <p className="networks-help">{help}</p>}
      <ul>
        {networks.map((network) => (
          <li key={network.id}>
            <button type="button" className="network-row" data-testid={`network-${network.id}`} onClick={() => choose(network)}>
              <NetworkMark network={network} />
              <span>{(names && network.exchangeName) || network.name}</span>
              {isPaused(network) && <span className="network-paused">{t("Paused")}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
