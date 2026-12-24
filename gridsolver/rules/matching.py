"""Items that each need a place of their own: a value for every cell of a house, a cell for every value."""

from collections.abc import Sequence


def tight_groups(places: Sequence[int]) -> list[tuple[list[int], int]] | None:
    """Split the items into groups that fill their places between them.

    ``places`` has for each item a mask of the places it can take, and with each
    group comes a mask of its places. No later item can have one of these: the
    group needs them all. Any other place an item has is part of some way to
    give every item its own (Regin 1994). Only the last group may have places
    to spare. None if there is no way at all.
    """
    place_of = [0] * len(places)  # a mask as well, here and in what follows
    item_at: dict[int, int] = {}
    taken = 0
    for start in range(len(places)):
        # Take a free place. If there is none others move over, each to the
        # place of the next one, along a shortest chain to a free place.
        mover: dict[int, int] = {}  # place -> the item that would move there
        reached = [start]
        seen = end = 0
        while reached and not end:
            following: list[int] = []
            for item in reached:
                new = places[item] & ~seen
                seen |= new
                end = new & ~taken
                if end:
                    end &= -end
                    mover[end] = item
                    break
                while new:
                    place = new & -new
                    new ^= place
                    mover[place] = item
                    following.append(item_at[place])
            reached = following
        if not end:
            return None
        taken |= end
        while end:
            item = mover[end]
            item_at[end] = item
            end, place_of[item] = place_of[item], end

    # An item can have the place of another one that, moving on in its turn,
    # gets back to the first or to a free place. The free places count as one
    # more item that could go anywhere.
    free = len(places)
    successors: list[Sequence[int]] = []
    for item, mask in enumerate(places):
        others = mask ^ place_of[item]
        their_items = []
        while others:
            place = others & -others
            others ^= place
            their_items.append(item_at.get(place, free))
        successors.append(their_items)
    successors.append(range(free))
    group_of = strong_components(successors)
    groups: list[list[int]] = [[] for _ in range(max(group_of) + 1)]
    for item in range(free):
        groups[group_of[item]].append(item)
    return [(group, sum(place_of[item] for item in group)) for group in groups if group]


def strong_components(successors: Sequence[Sequence[int]]) -> list[int]:
    """The strongly connected component of each node (iterative Tarjan).

    The numbers go against the arrows: a component comes after all those it leads to.
    """
    n = len(successors)
    index = [-1] * n
    low = [0] * n
    on_stack = [False] * n
    stack: list[int] = []
    component = [-1] * n
    counter = 0
    number = 0

    for root in range(n):
        if index[root] != -1:
            continue
        work = [(root, iter(successors[root]))]
        index[root] = low[root] = counter
        counter += 1
        stack.append(root)
        on_stack[root] = True
        while work:
            node, following = work[-1]
            for other in following:
                if index[other] == -1:
                    index[other] = low[other] = counter
                    counter += 1
                    stack.append(other)
                    on_stack[other] = True
                    work.append((other, iter(successors[other])))
                    break
                if on_stack[other]:
                    low[node] = min(low[node], index[other])
            else:
                work.pop()
                if low[node] == index[node]:
                    while True:
                        other = stack.pop()
                        on_stack[other] = False
                        component[other] = number
                        if other == node:
                            break
                    number += 1
                if work:
                    parent = work[-1][0]
                    low[parent] = min(low[parent], low[node])
    return component
