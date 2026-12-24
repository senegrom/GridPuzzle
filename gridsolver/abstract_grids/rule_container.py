from collections.abc import Collection, Iterable
from dataclasses import dataclass

from gridsolver.rules.rules import Guarantee, Rule


class RuleContainer:
    def __init__(self) -> None:
        self.rules: set[Rule] = set()
        self.rules_ia: set[Rule] = set()
        self.guarantees: set[Guarantee] = set()
        self.guarantees_ia: set[Guarantee] = set()

    def __eq__(self, other: object) -> bool:
        if type(other) is not type(self):
            return False
        return (
            self.rules == other.rules
            and self.rules_ia == other.rules_ia
            and self.guarantees == other.guarantees
            and self.guarantees_ia == other.guarantees_ia
        )


@dataclass(slots=True)
class RuleIndex:
    """Live rules in a fixed order. A set of them is a bitset: bit n for ``rules[n]``."""

    rules: tuple[Rule, ...]
    by_cell: list[int]
    using_guarantees: int
    watching_candidates: int

    @classmethod
    def build(cls, rules: Iterable[Rule], cell_count: int) -> "RuleIndex":
        index = cls(tuple(rules), [0] * cell_count, 0, 0)
        for number, rule in enumerate(index.rules):
            bit = 1 << number
            for cell in rule.cells:
                index.by_cell[cell] |= bit
            if rule.uses_guarantees:
                index.using_guarantees |= bit
            if rule.watches_candidates:
                index.watching_candidates |= bit
        return index

    def among(self, rules: Collection[Rule]) -> int:
        """Those of the live rules that are in ``rules``, told by identity: no hook runs."""
        if not rules:
            return 0
        chosen = set(map(id, rules))
        return sum(1 << number for number, rule in enumerate(self.rules) if id(rule) in chosen)

    def touching(self, cells: Iterable[int]) -> int:
        """The rules with any of the cells."""
        found = 0
        for cell in cells:
            found |= self.by_cell[cell]
        return found

    def containing(self, cells: Iterable[int]) -> int:
        """The rules with all of the cells."""
        found = -1
        for cell in cells:
            found &= self.by_cell[cell]
        return found
