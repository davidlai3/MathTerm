/*
  0/1 knapsack: choose a set $S$ of items with $\sum_{i \in S} w_i \le W$
  that maximizes $\sum_{i \in S} v_i$.

  $$
  f(i, c) = \begin{cases}
    f(i-1, c) & \text{if } w_i > c \\
    \max\bigl(f(i-1, c),\; v_i + f(i-1, c - w_i)\bigr) & \text{otherwise}
  \end{cases}
  $$

*/
int knapsack(const vector<int>& w, const vector<int>& v, int W) {
    vector<int> f(W + 1);
    for (size_t i = 0; i < w.size(); i++) {
        // going down, $f[c - w_i]$ still holds $f(i-1, c - w_i)$
        for (int c = W; c >= w[i]; c--) {
            f[c] = max(f[c], v[i] + f[c - w[i]]);
        }
    }
    return f[W]; // $O(nW)$ time, $O(W)$ space
}
