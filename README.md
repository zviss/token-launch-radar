# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zviss/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zviss/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over the sealed DefiLlama snapshot: it ranks 198 protocols that record no token by what their launch would be worth, using a value model calibrated from the snapshot's own figures — each category's multiple is the shrunk median market-cap/TVL of its already-trading peers, tilted by 7-day momentum, protocol maturity, and chain breadth. Every ranked protocol carries a concrete, costed farm plan (capital tier, gas budget, cadence, duration, risk line), and the bundled dashboard is sortable and filterable with a per-protocol detail view showing the full factor breakdown. The program is deterministic: two runs write identical bytes.

## Run it

```sh
node main.ts --input /input
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=zviss&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
