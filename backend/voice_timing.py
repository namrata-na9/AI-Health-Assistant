"""Per-response metrics containing only elapsed milliseconds."""
from time import perf_counter


def elapsed_ms(start):
    return (perf_counter() - start) * 1000


def set_timing(headers, **durations):
    value = ", ".join(f"{name};dur={duration:.2f}" for name, duration in durations.items()
                      if duration is not None)
    if value:
        headers["Server-Timing"] = value
