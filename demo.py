import numpy as np


def gaussian(x, mu=0.0, sigma=1.0):
    # Normal density: $\mathcal{N}(x \mid \mu, \sigma^2) \propto \exp\left(-(x-\mu)^2 / 2\sigma^2\right)$
    return np.exp(-((x - mu) ** 2) / (2 * sigma**2)) / (sigma * np.sqrt(2 * np.pi))


def softmax(z):
    # $\sigma(z)_i = e^{z_i} / \sum_{j} e^{z_j}$, shifted by $\max_j z_j$ for stability
    e = np.exp(z - z.max())
    return e / e.sum()


def gradient_step(theta, grad, lr=1e-2):
    # Gradient descent: $\theta_{t+1} = \theta_t - \eta \nabla_\theta J(\theta_t)$
    return theta - lr * grad


def dft(x):
    # $X_k = \sum_{n=0}^{N-1} x_n \, e^{-2\pi i k n / N}$, in $O(N^2)$ time
    n = np.arange(len(x))
    k = n.reshape(-1, 1)
    return np.exp(-2j * np.pi * k * n / len(x)) @ x


def l2_regularized_loss(X, y, w, lam):
    # $\mathcal{L}(w) = \lVert Xw - y \rVert_2^2 + \lambda \lVert w \rVert_2^2$
    r = X @ w - y
    return r @ r + lam * (w @ w)
