// The player's mana, experience and level. Pure logic, no browser APIs.

/** Mana to cast each spell. Held spells also drain per second while they last. */
export const COSTS = {
  sunder: 8, ember: 12, lift: 6, tempest: 40,
  meteor: 35, stasis: 30, singularity: 70, lance: 10, rapture: 50,
  tornado: 45, supernova: 85, dragon: 60, quake: 40,
  mend: 0,
};
export const DRAINS = { lift: 4, lance: 12 };   // mana per second

const BASE_MANA = 100, MANA_PER_LEVEL = 10;
const REGEN = 11;              // mana per second
const XP_PER_PIECE = 6;        // for each standing piece knocked loose

/** Experience needed to go from `level` to the next one. */
export const xpToNext = (level) => Math.round(120 * Math.pow(level, 1.4));

export class Progress {
  constructor() {
    this.level = 1;
    this.xp = 0;
    this.mana = BASE_MANA;
  }

  get maxMana() { return BASE_MANA + MANA_PER_LEVEL * (this.level - 1); }
  get xpFraction() { return this.xp / xpToNext(this.level); }
  get manaFraction() { return this.mana / this.maxMana; }

  canAfford(spell) { return this.mana >= (COSTS[spell] || 0); }

  /** Pay for a spell. Returns false, and takes nothing, when there is not enough mana. */
  spend(spell) {
    if (!this.canAfford(spell)) return false;
    this.mana -= COSTS[spell] || 0;
    return true;
  }

  /**
   * Drain a held spell for one frame.
   * @returns {boolean} false when the mana has run out and the spell must end
   */
  drain(spell, dt) {
    this.mana = Math.max(0, this.mana - (DRAINS[spell] || 0) * dt);
    return this.mana > 0;
  }

  /** Mana comes back over time, except while a spell is draining it. */
  regen(dt, draining = false) {
    if (!draining) this.mana = Math.min(this.maxMana, this.mana + REGEN * dt);
  }

  /**
   * Experience for knocking pieces loose.
   * @returns {number} how many levels were gained (usually 0)
   */
  reward(pieces) {
    this.xp += pieces * XP_PER_PIECE;
    let gained = 0;
    while (this.xp >= xpToNext(this.level)) {
      this.xp -= xpToNext(this.level);
      this.level++;
      gained++;
    }
    if (gained) this.mana = this.maxMana;   // a level-up refills the bar
    return gained;
  }
}
