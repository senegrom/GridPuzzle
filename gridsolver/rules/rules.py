import numbers
import zlib
from abc import ABC, abstractmethod
from collections.abc import Callable, Iterable, MutableSequence, Sequence
from functools import cache
from typing import NamedTuple

from gridsolver import util
from gridsolver.abstract_grids.gridsize_container import GridSizeContainer


type IdxType = int | tuple[int, int]
type IdxTypeSlice = int | tuple[int, int] | slice
type TCellCreator = Callable[["Rule"], Iterable[IdxType]]


class InvalidGrid(Exception):
    """The grid has no solution; ``cells`` are those where it shows, if known."""

    cells: tuple[int, ...] = ()   # also for a subclass with its own __init__

    def __init__(self, *args: object, cells: Iterable[int] = ()) -> None:
        super().__init__(*args)
        self.cells = tuple(cells)


class RuleAlwaysSatisfied(Exception):
    pass


def _format_coord(index: int, rows: int) -> str:
    return f"({index % rows},{index // rows})"


class Guarantee(NamedTuple):
    val: int
    cells: frozenset[int]
    rows: int
    cols: int

    # Equality remains type-strict; unequal types may legally share a hash.
    __hash__ = tuple.__hash__

    def __eq__(self, other: object) -> bool:
        return type(other) is Guarantee and tuple.__eq__(self, other)

    # NOT redundant: without this override a NamedTuple inherits tuple.__ne__,
    # which would contradict the type-strict __eq__ above.
    def __ne__(self, other: object) -> bool:
        return not self.__eq__(other)


def validated_guarantee_cells(raw_cell_container, cell_count: int) -> frozenset[int]:
    """Validate and canonicalise a Guarantee cell container.

    Shared by Grid._normalize_guarantee and the solution validator so the
    two input boundaries cannot drift apart.
    """
    if isinstance(raw_cell_container, (str, bytes, bytearray)):
        raise TypeError("Guarantee cells must be an iterable of integers")
    try:
        raw_cells = tuple(raw_cell_container)
    except TypeError as exc:
        raise TypeError(
            "Guarantee cells must be an iterable of integers"
        ) from exc
    if not raw_cells:
        raise ValueError("Guarantee cells must not be empty")

    cells: set[int] = set()
    for raw_cell in raw_cells:
        if isinstance(raw_cell, bool) or not isinstance(raw_cell, numbers.Integral):
            raise TypeError("Guarantee cells must be integers")
        cell = int(raw_cell)
        if not 0 <= cell < cell_count:
            raise ValueError(
                f"Guarantee cell {cell} is outside 0..{cell_count - 1}"
            )
        cells.add(cell)
    return frozenset(cells)


@cache
def _stable_rule_type_tag(rule_type: type["Rule"]) -> int:
    """Return a deterministic integer tag for a concrete rule class."""
    identity = (
        f"{rule_type.__module__}\0{rule_type.__qualname__}"
    ).encode("utf-8")
    return zlib.crc32(identity)


type TApplyResult = tuple[
    bool,
    Iterable["Rule"] | None,
    Iterable[Guarantee] | None,
]


class Rule(ABC):
    __slots__ = (
        "cells",
        "_rows",
        "_cols",
        "_max_elem",
        "len_cells",
        "_frozen",
        "_base_hash_cache",
    )

    # False lets the solver skip per-rule guarantee-list construction. Every
    # subclass whose apply() body reads guarantees must set this to True.
    uses_guarantees = False

    # False for a rule that only passes on known values and guarantees: after
    # its first turn it has something to say only when a cell became known or
    # a guarantee came. A subclass may look at more, so it says so for itself.
    watches_candidates = True

    # Rules defined outside gridsolver get detached sandbox state during
    # propagation; built-ins run on the live containers. Computed once per
    # subclass so the propagation hot path pays one attribute read.
    _is_extension = False

    def __init_subclass__(cls, **kwargs) -> None:
        super().__init_subclass__(**kwargs)
        cls._is_extension = not cls.__module__.startswith("gridsolver.")
        cls.watches_candidates = cls.__dict__.get("watches_candidates", True)

    def __setattr__(self, name: str, value: object) -> None:
        if getattr(self, "_frozen", False):
            raise AttributeError(
                f"{type(self).__name__} is immutable after hashing or registration"
            )
        object.__setattr__(self, name, value)

    def __setstate__(self, state: object) -> None:
        """Restore default pickle state without reopening public mutation.

        CPython's default state for a slotted class is ``(dict, slots)``.
        Bypass ``__setattr__`` here so a frozen rule can be reconstructed in
        any slot order, while ordinary assignments remain forbidden.
        """
        if isinstance(state, tuple) and len(state) == 2:
            dict_state, slot_state = state
        else:
            dict_state, slot_state = state, None

        if dict_state:
            object.__getattribute__(self, "__dict__").update(dict_state)
        if slot_state:
            for name, value in slot_state.items():
                object.__setattr__(self, name, value)

    def __delattr__(self, name: str) -> None:
        if getattr(self, "_frozen", False):
            raise AttributeError(
                f"{type(self).__name__} is immutable after hashing or registration"
            )
        object.__delattr__(self, name)

    def freeze(self) -> "Rule":
        object.__setattr__(self, "_frozen", True)
        return self

    def __init__(
        self,
        gsz: GridSizeContainer,
        cells: Iterable[IdxType] | None = None,
        cell_creator: TCellCreator | None = None,
        *,
        _clip_outside_after_first: bool = False,
    ) -> None:
        object.__setattr__(self, "_frozen", False)
        object.__setattr__(self, "_base_hash_cache", None)
        self._rows = gsz.rows
        self._cols = gsz.cols
        self._max_elem = gsz.max_elem

        if cells is not None:
            source = cells
            sort_cells = False
        elif cell_creator is not None:
            source = cell_creator(self)
            sort_cells = True
        else:
            raise ValueError("A rule requires cells or a cell_creator")

        try:
            first, replay = util.peek(source)
        except ValueError as exc:
            raise ValueError(f"{type(self).__name__} cells must not be empty") from exc

        raw_cells = list(replay)
        if sort_cells:
            raw_cells.sort()

        cell_count = self._rows * self._cols
        normalized: list[int] = []
        if isinstance(first, numbers.Integral) and not isinstance(first, bool):
            for position, raw_cell in enumerate(raw_cells):
                if isinstance(raw_cell, bool) or not isinstance(raw_cell, numbers.Integral):
                    raise TypeError("Rule cells must not mix integer and coordinate forms")
                cell = int(raw_cell)
                if not 0 <= cell < cell_count:
                    if _clip_outside_after_first and position > 0:
                        continue
                    raise ValueError(
                        f"{type(self).__name__} cell {cell} is outside "
                        f"0..{cell_count - 1}"
                    )
                normalized.append(cell)
        else:
            for position, coordinate in enumerate(raw_cells):
                if (
                    isinstance(coordinate, (str, bytes, bytearray))
                    or not isinstance(coordinate, Sequence)
                    or len(coordinate) != 2
                    or any(
                        isinstance(value, bool) or not isinstance(value, numbers.Integral)
                        for value in coordinate
                    )
                ):
                    raise TypeError(f"Invalid rule coordinate {coordinate!r}")
                row, col = map(int, coordinate)
                if not (0 <= row < self._rows and 0 <= col < self._cols):
                    if _clip_outside_after_first and position > 0:
                        continue
                    raise ValueError(
                        f"{type(self).__name__} coordinate {(row, col)!r} is outside "
                        f"a {self._rows}x{self._cols} grid"
                    )
                normalized.append(row + col * self._rows)

        if len(normalized) != len(set(normalized)):
            raise ValueError(f"{type(self).__name__} cells must be unique")

        self.cells: tuple[int, ...] = tuple(normalized)
        self.len_cells = len(self.cells)

    def cells_as_row_or_column(self, idx: int, row_wise: bool) -> Iterable[IdxType]:
        if row_wise:
            return (idx + col * self._rows for col in range(self._cols))
        return (idx * self._rows + row for row in range(self._rows))

    @abstractmethod
    def apply(
        self,
        known: MutableSequence[int],
        candidates: tuple[set[int], ...],
        guarantees: Iterable[Guarantee] | None = None,
    ) -> TApplyResult:
        raise NotImplementedError

    def __repr__(self) -> str:
        cell_str = ", ".join(_format_coord(cell, self._rows) for cell in self.cells)
        return f"{type(self).__name__}[{cell_str}]"

    def __eq__(self, other: object) -> bool:
        if type(other) is not type(self):
            return False
        return (
            len(self.cells) == len(other.cells)
            and self._rows == other._rows
            and self._cols == other._cols
            and self._max_elem == other._max_elem
            and self.cells == other.cells
        )

    def __hash__(self) -> int:
        cached = getattr(self, "_base_hash_cache", None)
        if cached is not None and getattr(self, "_frozen", False):
            return cached

        self.freeze()
        # The cache survives pickle round trips. Avoid type/string hashes,
        # which are process-local, by reducing the class identity to a
        # deterministic integer and hashing only integers/tuples of integers.
        cached = hash(
            (
                _stable_rule_type_tag(type(self)),
                self.cells,
                self._rows,
                self._cols,
                self._max_elem,
                self.len_cells,
            )
        )
        object.__setattr__(self, "_base_hash_cache", cached)
        return cached

    def invalidate_current_cells_and_raise_invalid_grid(
        self,
        candidates: tuple[set[int], ...],
    ) -> None:
        for cell in self.cells:
            candidates[cell].clear()
        raise InvalidGrid()


class UnsatisfiableRule(Rule):
    """A constraint that no assignment of its cells can meet.

    Load-time analysis adds one when the puzzle definition already rules out
    every solution, so the puzzle solves to zero solutions (at the first
    propagation, without search) instead of raising. ``reason`` records why.
    """

    __slots__ = ("reason",)

    def __init__(
        self,
        gsz: GridSizeContainer,
        cells: Iterable[IdxType],
        reason: str,
    ) -> None:
        super().__init__(gsz, cells, None)
        self.cells = tuple(sorted(self.cells))
        self.reason = str(reason)

    def apply(
        self,
        known: MutableSequence[int],
        candidates: tuple[set[int], ...],
        guarantees: Iterable[Guarantee] | None = None,
    ) -> TApplyResult:
        self.invalidate_current_cells_and_raise_invalid_grid(candidates)

    def __repr__(self) -> str:
        cell_str = ", ".join(_format_coord(cell, self._rows) for cell in self.cells)
        return f"{type(self).__name__}[{self.reason}: {cell_str}]"

    def __eq__(self, other: object) -> bool:
        return super().__eq__(other) and self.reason == other.reason

    # The reason stays out of the hash: string hashes are process-local, and
    # equal rules still hash equally from their cells alone.
    __hash__ = Rule.__hash__
