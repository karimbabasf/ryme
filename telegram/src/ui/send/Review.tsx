import { compare, exactText, isZero } from "../../amount";
import { useApp, useWallet } from "../context";
import { digits, dollars, worth } from "../format";
import { Address } from "../kit/Address";
import { fitting } from "../kit/AmountInput";
import { Approve } from "../kit/Approve";
import { CoinIcon } from "../kit/CoinIcon";
import { Icon } from "../kit/Icon";
import { GetSome, useKnown } from "../kit/Nothing";
import { NetworkMark } from "../kit/NetworkMark";
import { Foot, PageTitle } from "../kit/PageFrame";
import { Scroller } from "../kit/Scroller";
import { WayOnButton } from "../kit/wayOn";
import { useStore } from "../store";
import { isSlow, sentence } from "../words";
import type { SendModel } from "./model";
import { t, tp } from "../i18n";

/**
 * Everything that will be signed, read from the quote and never from the form: the whole address, every digit of every
 * amount, the comment.
 */
export function Review({ send }: { send: SendModel }) {
  const { model, face } = useApp();
  const { quote, problem, isNew, isQuoting } = useStore(send, (s) => s);
  const coin = useWallet((s) => s.snapshot?.coins.find((c) => c.id === quote?.request.coin)) ?? send.coin;
  const isHolding = useStore(send.approving, (s) => s.isUnderWay || s.isAsking);
  const known = useKnown(coin);
  if (!quote) return null;
  const { request, fee, arrives, minimum, payments } = quote;
  const exact = (value: typeof fee) => `${digits(exactText(value))} ${coin.symbol}`;
  const value = worth(coin, request.amount);
  // GRAM pays its fee on top, so the person gets all of it.
  const isOnTop = compare(arrives, request.amount) >= 0 && !isZero(fee);
  const enter = { "data-enter": "fade", "data-leave": "" } as const;
  return (
    <>
      <PageTitle text={t("Review")} />
      <Scroller id="review-page">
        <div className="review-head">
          <span className="review-mark" data-glide={`icon-${coin.id}`} data-glide-as="size" data-enter="fade" data-leave="">
            <CoinIcon coin={coin} />
          </span>
          <p className="review-amount fits" style={fitting(exact(request.amount))} data-glide="send-amount" data-glide-as="cross" data-leave="" data-testid="review-amount">
            {exact(request.amount)}
          </p>
          {value !== null && (
            <p className="review-worth" {...enter}>
              {dollars(value)}
            </p>
          )}
        </div>
        <section className="card review">
          <span className="ground" data-glide="send-facts" data-glide-as="box" data-enter="fade" data-enter-wait={120} data-leave="" />
          <div {...enter}>
            <h2 className="card-label">{t("To")}</h2>
            <Address text={request.address} id="review-address" />
            <dl className="facts">
              {request.comment && (
                <div>
                  <dt>{t("Comment")}</dt>
                  <dd className="as-signed" data-testid="review-comment">{request.comment}</dd>
                </div>
              )}
              <div>
                <dt>{t("Network")}</dt>
                <dd className="with-mark">
                  <NetworkMark network={request.network} /> {request.network.name}
                </dd>
              </div>
              <div>
                <dt>{t("They get")}</dt>
                <dd data-testid="review-arrives">{exact(arrives)}</dd>
              </div>
              {compare(minimum, arrives) < 0 && (
                <div>
                  <dt>{t("They get at least")}</dt>
                  <dd>{exact(minimum)}</dd>
                </div>
              )}
              <div>
                <dt>{isOnTop ? t("Fee, on top") : t("Fee")}</dt>
                <dd>{exact(fee)}</dd>
              </div>
              <div>
                <dt>{t("Arrives")}</dt>
                <dd>{payments > 1 ? tp(payments, { one: "In {count} payment", other: "In {count} payments" }) : isSlow(request.network) ? t("Up to half an hour") : t("In about a minute")}</dd>
              </div>
            </dl>
          </div>
        </section>
        {isNew && !problem && (
          <p className="form-note" role="alert" data-testid="review-new">
            {t("Your money has not moved. The price got worse, so here is the new one.")}
          </p>
        )}
        {problem ? (
          <p className="form-note" role="alert" data-testid="review-trouble">
            {sentence(problem, face, send.state.hasTried)}
          </p>
        ) : (
          <p className="review-warning" {...enter}>
            <Icon name="info" size={18} />
            <span data-testid="send-final">
              {payments > 1
                ? tp(payments, {
                    one: "It goes as {count} payment. Check the address once more, a send can't be undone.",
                    other: "It goes as {count} payments. Check the address once more, a send can't be undone.",
                  })
                : t("Check the address once more, a send can't be undone.")}
            </span>
          </p>
        )}
      </Scroller>
      <Foot>
        {problem ? (
          <WayOnButton problem={problem} edit={() => send.goTo("edit")} again={() => void send.review()} seeActivity={() => model.seeActivity()} id="send-retry" />
        ) : known !== "some" && !isHolding ? (
          <GetSome coin={coin} known={known} />
        ) : (
          <Approve
            approving={send.approving}
            verb={t("button|Send")}
            going={t("Sending")}
            first={t("Getting the final fee")}
            waitsFor={send.isReady ? null : t("Getting a price")}
            isBusy={isQuoting}
            purpose={t("Enter your wallet password to send {amount}.", { amount: exact(request.amount) })}
            submit={(approval) => send.submit(approval)}
          />
        )}
      </Foot>
    </>
  );
}
