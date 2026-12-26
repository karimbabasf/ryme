/** Every moving value in the app, taken from the iPhone app's Swift. CSS reads the same ones from tokens.css. */

/** SwiftUI's `.spring(duration: 0.38, bounce: 0)`: critically damped, and a new tap retargets it mid-flight. */
const response = 0.38;
export const stiffness = (2 * Math.PI) / response;
/** Seconds until what is left of a full screen of travel is under half a pixel. */
export const springSpan = 0.62;

export const leaving = { duration: 120, easing: "ease-out" } as const;
export const arriving = { duration: 160, wait: 200, easing: "ease-out" } as const;
/** Reduce Motion: things change place at once and the page fades in. */
export const still = { duration: 200, easing: "linear" } as const;
/** The price line draws once. */
export const draw = { duration: 700, easing: "cubic-bezier(0, 0, 0.58, 1)" } as const;
/** Between two rows of a list that rises in. */
export const stagger = 50;
/** How far "up and away" is, and how far a row rises. */
export const drift = 14;
/** What a card shows starts to appear while its edges still travel: the card keeps it inside. */
export const revealing = 90;
