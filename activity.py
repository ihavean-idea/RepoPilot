"""Optional per-run progress reporting without a server dependency."""
from contextvars import ContextVar

listener = ContextVar("activity", default=None)


def emit(stage, message):
    callback = listener.get()
    if callback:
        callback(stage, message)
