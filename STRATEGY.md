# CleanTape Rider — evidence

Entry rule: buy only inside a coin's first 4–8 trades when at least 8
distinct non-creator buyers have bought, sell SOL is at most 2% of buy
SOL, no single sell exceeds 0.5 SOL, the creator has not sold, real
reserve is at least 0.5 SOL, and price is between creation and +300%.
Stake 0.3 SOL once per coin. Exits: +100% take-profit, −7% stop,
instant exit on a ≥5 SOL sell or any creator sell, 6,000-slot cap.

Dev-window result (this kit's dataset, kit sim port, shipped files):
net +0.066857 SOL vs 0 for holding cash; 42 fills, 21 coins, 21 round
trips, 5 wins, max drawdown 1.64%, 0 rejected, 2 failed. Without
failed transactions +0.057472 SOL; at double fees −0.000861 SOL.
Repeat run identical (deterministic). Guardrails met: 21 distinct
mints (minimum 20), drawdown far under 50%.

Honest caveats: the best three coins contribute +0.382 SOL while the
other eighteen sum about −0.315 SOL — a concentrated, lottery-like
profile. The filter is knife-edge: loosening buyer count, trade window
or sell ratio turned the same window negative in earlier sweeps. The
final grades on a fresh six-hour window, so this dev result is
evidence the gate passes, not a promise about the final.
