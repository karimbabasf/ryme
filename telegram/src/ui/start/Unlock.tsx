import { useEffect, useState } from "react";
import { Approving } from "../approving";
import { useApp, useWallet } from "../context";
import { glide } from "../glide";
import { Approve } from "../kit/Approve";
import { Brand } from "../kit/Brand";
import { Button } from "../kit/Button";
import { t } from "../i18n";
import { tap } from "../shell";
import { reason } from "../words";
import { mark, Start } from "./Start";

/**
 * Nobody logs out here. Who has neither the password nor the face types the 12 words and picks a new password, and the wallet stays on
 * the phone all the time, so nobody can swap it for one of their own.
 */
export function Unlock() {
  const { model, face } = useApp();
  const isLockedByHand = useWallet((s) => s.isLockedByHand);
  const [approving] = useState(() => new Approving(false));
  const [trouble, setTrouble] = useState<string | null>(null);
  const [recovers, setRecovers] = useState(false);
  // The 12 words set it, and the wallet did not open by itself after that.
  const [hasNewPassword, setNewPassword] = useState(false);
  useEffect(() => () => approving.callOff(), [approving]);
  const turn = (next: boolean) => {
    approving.callOff();
    glide(() => setRecovers(next));
  };
  if (recovers) return <Start leave={() => turn(false)} passwordIsSet={() => setNewPassword(true)} />;
  return (
    <div className="front">
      <div className="front-middle">
        <h1 className="front-brand" aria-label="Ryme">
          <Brand size={mark()} className="landing" />
        </h1>
        <p className="front-text" role={trouble ? "alert" : undefined} data-enter="fade" data-enter-wait={300} data-leave="up">
          {trouble ?? (hasNewPassword ? t("Your new password is set. Use it to open your wallet.") : t("Locked. Nobody sees your money but you."))}
        </p>
      </div>
      <div className="foot" data-enter="fade" data-enter-wait={300} data-leave="">
        <Approve
          approving={approving}
          verb={t("Unlock")}
          action={t("Unlock")}
          waitsFor={null}
          purpose={t("Enter your wallet password to open it.")}
          startsAlone={!isLockedByHand && !hasNewPassword}
          opens
          forgot={() => turn(true)}
          submit={async (approval) => {
            setTrouble(null);
            const answer = await approving.run(approval, (how) => model.service.unlock(how));
            if (answer.kind === "calledOff") return null;
            if (answer.kind === "problem") {
              // The password sheet says these itself.
              if (!["faceRefused", "wrongPassword", "waitBeforeTrying"].includes(answer.problem.kind)) setTrouble(t("Your wallet is still locked. {reason}", { reason: reason(answer.problem, face) }));
              return answer.problem;
            }
            model.enter();
            return null;
          }}
        />
        <Button look="plain" onClick={() => (tap(), turn(true))} id="locked-out">
          {t("Can't get in?")}
        </Button>
      </div>
    </div>
  );
}
