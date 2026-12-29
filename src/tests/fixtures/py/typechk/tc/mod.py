from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from tc.heavy import BigThing


def go():
    from tc.light import SmallThing
    return SmallThing
