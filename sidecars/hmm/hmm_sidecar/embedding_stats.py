from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class EmbedStats:
    """Per-call cache accounting for one ``CachedEmbedder.embed`` invocation.

    ``fetched`` is the number of texts that actually crossed the network. It is
    the interesting one: the policy embeds the whole conversation on every turn,
    so a warm cache should leave only the newest turn(s) to fetch, and a
    persistently high ``fetched`` means the cache is not doing its job (each
    process holds its own LRU, so a session spread across instances re-fetches
    turns another instance already has).
    """

    requested: int
    unique: int
    cached: int
    fetched: int
