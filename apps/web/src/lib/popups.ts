/**
 * At most one proactive pop-up per Mini App open: the upgrade nudges (`UpgradeNudges`) and the star rating
 * (`RatingPrompt`) both check and set this.
 */
let shown = false;

export const popupShownThisOpen = () => shown;
export const markPopupShown = () => {
  shown = true;
};
