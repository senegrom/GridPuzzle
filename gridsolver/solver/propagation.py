import itertools
from array import ArrayType
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field

from gridsolver.abstract_grids.grid import Grid, SolveStatus
from gridsolver.rules.rules import Guarantee, InvalidGrid, Rule, RuleAlwaysSatisfied
from gridsolver.solver.solve_guarantees import filter_guarantees
from gridsolver.solver.solver_log import lg as _lg
from gridsolver.util import iter_bits


type PropagationSnapshot = tuple[bytes, int, int, int]


@dataclass(slots=True)
class BranchConsensus:
    """Aggregate deductions shared by every observed valid branch."""

    branch_count: int = 0
    common_known: list[int] = field(default_factory=list)
    candidate_union: list[set[int]] = field(default_factory=list)

    def observe(self, grid: Grid) -> None:
        """Merge one valid branch without retaining its full grid state."""
        if self.branch_count == 0:
            self.common_known.extend(grid._known)
            self.candidate_union.extend(
                set(possible) for possible in grid._candidates
            )
        else:
            for cell, value in enumerate(grid._known):
                if self.common_known[cell] != value:
                    self.common_known[cell] = 0
            for seen, possible in zip(
                self.candidate_union,
                grid._candidates,
            ):
                seen.update(possible)
        self.branch_count += 1

    def is_void(self, grid: Grid) -> bool:
        """Whether nothing follows for ``grid``, whatever further branches come."""
        if self.branch_count == 0:
            return False
        return all(
            grid._known[cell] or not known and grid._candidates[cell] <= seen
            for cell, (known, seen) in enumerate(zip(self.common_known, self.candidate_union))
        )

    def forced_value(self, cell: int) -> int:
        if self.branch_count == 0:
            return 0
        return self.common_known[cell]

    def common_eliminations(
        self,
        cell: int,
        possible: set[int],
    ) -> set[int]:
        if self.branch_count == 0:
            return set()
        return possible - self.candidate_union[cell]


# noinspection PyProtectedMember
def apply_consensus(
    grid: Grid,
    consensus: BranchConsensus,
    skip_cells: frozenset[int],
    label: str,
    source: str,
    coord,
) -> bool:
    """Apply forced values and eliminations shared by every valid branch."""
    candidates = grid._candidates
    known = grid._known
    made_progress = False

    for cell in range(grid.len):
        if cell in skip_cells or known[cell] > 0:
            continue
        forced_value = consensus.forced_value(cell)
        if forced_value <= 0:
            continue
        _lg.on and _lg.logr(
            label,
            f"all {consensus.branch_count} branches force "
            f"{coord(cell)}={forced_value} from {source}",
            coord(cell),
        )
        candidates[cell].intersection_update((forced_value,))
        if not candidates[cell]:
            raise InvalidGrid()
        made_progress = True

    for cell in range(grid.len):
        if (
            cell in skip_cells
            or known[cell] > 0
            or len(candidates[cell]) <= 1
        ):
            continue
        common_eliminations = consensus.common_eliminations(
            cell,
            candidates[cell],
        )
        for value in sorted(common_eliminations):
            _lg.on and _lg.logr(
                label,
                f"{value} removed from {coord(cell)} "
                f"(all {consensus.branch_count} branches from {source} eliminate)",
                coord(cell),
            )
            candidates[cell].discard(value)
            if not candidates[cell]:
                raise InvalidGrid()
            made_progress = True

    return made_progress


_NO_GUARANTEES: tuple[Guarantee, ...] = ()


def propagation_snapshot(grid: Grid) -> PropagationSnapshot:
    """Return the complete monotone state used for fixpoint detection."""
    return (
        bytes(grid._known),
        sum(map(len, grid._candidates)),
        len(grid.rules) + len(grid.guarantees),
        len(grid.rules_ia) + len(grid.guarantees_ia),
    )


def _build_guarantee_index(grid: Grid) -> dict[int, list[Guarantee]]:
    index: dict[int, list[Guarantee]] = {}
    for guarantee in grid.guarantees:
        index.setdefault(min(guarantee.cells), []).append(guarantee)
    return index


def relevant_guarantees(grid: Grid, rule: Rule) -> Iterable[Guarantee]:
    """Return the guarantee superset that may affect ``rule``.

    Relevance depends only on the rule cells and live guarantee set. The
    min-cell index is cached with the guarantee-only lifecycle and
    amortizes well; a per-rule result cache was measured at 55-80% miss
    (every guarantee change drops it), so the small bucket walk is done
    fresh instead of cached. The list is safely re-iterable (SaEAMO reads
    it twice).
    """
    if type(rule)._is_extension:
        uses_guarantees, cells = grid._read_rule_metadata(
            rule, lambda item: (bool(item.uses_guarantees), tuple(item.cells)),
        )
        if not uses_guarantees:
            return _NO_GUARANTEES
    else:
        if not rule.uses_guarantees:
            return _NO_GUARANTEES
        cells = rule.cells
    index = grid.cached_guarantee_struct(
        "gts_by_min_cell",
        lambda: _build_guarantee_index(grid),
    )
    return [
        guarantee
        for cell in cells
        for guarantee in index.get(cell, ())
    ]


# noinspection PyProtectedMember
def _due_rules(grid: Grid) -> Iterator[tuple[Rule, list[Guarantee] | None]]:
    """Each due rule at its turn, with the guarantees that are news to it; None stands for all.

    A rule that does not watch candidates has passed on what it knew at its
    last turn. It is skipped unless one of its cells became known or a
    guarantee came whose cells it all contains.
    """
    dirty = grid._trail_state.dirty
    everything, new_rules = dirty.all_rules, dirty.rules.copy()
    known = [cell for cell in dirty.rule_cells if grid._known[cell]]
    added = list(grid.guarantees) if everything else [
        guarantee for guarantee in dirty.rule_guarantees if guarantee in grid.guarantees
    ]
    index, due = grid.take_dirty_rules()
    stirred = due if everything else index.touching(known)
    hearing_all = index.watching_candidates | (0 if everything else index.among(new_rules))
    hearing_news = due & index.using_guarantees & ~hearing_all

    # Per rule its news by first cell, then as they came: the order in which
    # relevant_guarantees lists all of them.
    news: dict[int, list[tuple[int, int, Guarantee]]] = {}
    containing: dict[frozenset[int], int] = {}
    serial = itertools.count()
    taken = 0
    for number in iter_bits(due):
        for guarantee in added:
            cells = guarantee.cells
            if cells not in containing:
                containing[cells] = index.containing(cells) & hearing_news
            if containing[cells]:
                entry = min(cells), next(serial), guarantee
                for hearing in iter_bits(containing[cells]):
                    news.setdefault(hearing, []).append(entry)
        if hearing_all >> number & 1:
            yield index.rules[number], None
        elif number in news:
            yield index.rules[number], [guarantee for _, _, guarantee in sorted(news[number])]
        elif stirred >> number & 1:
            yield index.rules[number], []
        # What this rule has added is news to the next ones.
        added = grid._trail_state.dirty.rule_guarantees[taken:]
        taken += len(added)


def update_known_from_candidates(
    setitem: Callable[[int, int], None],
    candidates: tuple[set[int], ...],
    known: ArrayType,
) -> None:
    for cell, possible in enumerate(candidates):
        value = known[cell]
        if value:
            if len(possible) != 1 or value not in possible:
                possible.intersection_update((value,))
                if not possible:
                    raise InvalidGrid(f"candidates exclude the given at cell {cell}")
        elif len(possible) == 1:
            setitem(cell, next(iter(possible)))


def update_candidates_from_known(candidates: tuple[set[int], ...], known: ArrayType) -> None:
    for possible, value in zip(candidates, known):
        if value > 0 and (len(possible) != 1 or value not in possible):
            possible.intersection_update((value,))


# noinspection PyProtectedMember
def _validated_extension_rule_state(
    grid: Grid,
    known_view: list[int],
    candidate_views: tuple[set[int], ...],
) -> tuple[tuple[int, ...], tuple[frozenset[int], ...]]:
    """Validate detached extension mutations without touching the live grid."""
    if len(known_view) != grid.len or len(candidate_views) != grid.len:
        raise ValueError("rule extension changed the grid state length")

    normalized_candidates: list[frozenset[int]] = []
    for cell, values in enumerate(candidate_views):
        try:
            normalized = frozenset(values)
        except TypeError as exc:
            raise TypeError(
                f"rule extension candidates for cell {cell} must be iterable"
            ) from exc
        if any(type(value) is not int for value in normalized):
            raise TypeError("rule extension candidates must be integers")
        if any(value < 1 or value > grid.max_elem for value in normalized):
            raise ValueError("rule extension candidate outside the grid domain")
        if not normalized:
            raise InvalidGrid(f"rule extension emptied cell {cell}")
        if not normalized.issubset(grid._candidates[cell]):
            raise ValueError("rule extensions may only remove candidates")
        normalized_candidates.append(normalized)

    normalized_known: list[int] = []
    for cell, value in enumerate(known_view):
        if type(value) is not int:
            raise TypeError("rule extension known values must be integers")
        if value < 0 or value > grid.max_elem:
            raise ValueError("rule extension known value outside the grid domain")
        current = grid._known[cell]
        if current and value != current:
            raise ValueError("rule extension changed an existing known value")
        if value and value not in normalized_candidates[cell]:
            raise InvalidGrid(
                f"rule extension removed its known value from cell {cell}"
            )
        normalized_known.append(value)

    return tuple(normalized_known), tuple(normalized_candidates)


# noinspection PyProtectedMember
def _commit_extension_rule_state(
    grid: Grid,
    state: tuple[tuple[int, ...], tuple[frozenset[int], ...]],
) -> None:
    """Publish a fully validated detached extension result."""
    known, candidates = state
    for current, narrowed in zip(grid._candidates, candidates, strict=True):
        current.intersection_update(narrowed)
    for cell, value in enumerate(known):
        if value and not grid._known[cell]:
            grid[cell] = value


def _prepare_rule_output(
    grid: Grid,
    rule: Rule,
    known: ArrayType | list[int],
    candidates: tuple[set[int], ...],
) -> tuple[bool, tuple[Rule, ...] | None, tuple[Guarantee, ...] | None]:
    """Apply one rule and materialize its explicit structural outputs."""
    try:
        refresh, new_rules, new_guarantees = rule.apply(
            known, candidates, relevant_guarantees(grid, rule),
        )
    except RuleAlwaysSatisfied:
        refresh, new_rules, new_guarantees = True, (), None
    prepared_rules = (
        None if new_rules is None
        else tuple(grid._validate_rule(item)[0] for item in new_rules)
    )
    prepared_guarantees = (
        None if new_guarantees is None
        else grid._normalize_guarantees(new_guarantees)
    )
    return refresh, prepared_rules, prepared_guarantees


def apply_rules(grid: Grid) -> None:
    """Apply every currently active rule exactly once."""
    known = grid._known
    candidates = grid._candidates

    try:
        for rule, news in _due_rules(grid):
            if type(rule)._is_extension:
                rule_known = list(known)
                rule_candidates = tuple(set(values) for values in candidates)
                with grid._extension_sandbox():
                    refresh, prepared_rules, prepared_guarantees = _prepare_rule_output(
                        grid, rule, rule_known, rule_candidates,
                    )
                    if not isinstance(refresh, bool):
                        raise TypeError("rule extension changed flag must be boolean")
                # Compare explicit output against the restored input, after
                # discarding incidental mutations through a captured grid.
                extension_state = _validated_extension_rule_state(
                    grid, rule_known, rule_candidates,
                )
            else:
                # Keep this very hot built-in path inline; only extensions
                # pay for detached state and the sandbox preparation helper.
                try:
                    refresh, new_rules, new_guarantees = rule.apply(
                        known, candidates, relevant_guarantees(grid, rule) if news is None else news,
                    )
                except RuleAlwaysSatisfied:
                    # Known cells keep just their value: nothing to refresh.
                    refresh, new_rules, new_guarantees = False, (), None
                prepared_rules = (
                    None if new_rules is None
                    else tuple(grid._validate_rule(item)[0] for item in new_rules)
                )
                prepared_guarantees = (
                    None if new_guarantees is None
                    else grid._normalize_guarantees(new_guarantees, trusted=True)
                )
                extension_state = None

            # Additions and source removal share one preparation phase. A
            # failing source hash/equality must not leave replacements or
            # guarantees installed. All remaining outputs are canonical data.
            if prepared_rules is not None:
                grid._update_rules_checked(prepared_rules, deactivate=rule)
            if prepared_guarantees is not None:
                grid._add_normalized_gtees(prepared_guarantees)

            if extension_state is not None:
                _commit_extension_rule_state(grid, extension_state)
            if refresh:
                update_candidates_from_known(candidates, known)
    except BaseException as error:
        # An extension's own hash can put the rules in another order on every
        # run, and so decide which of them meets a contradiction: not counted.
        if isinstance(error, InvalidGrid) and not grid._has_untrusted_rule_set_methods:
            for cell in error.cells:
                grid.trouble[cell] += 1
        # Include selection itself, not just the loop body: custom selection,
        # hash, equality, metadata and application failures must all be retryable.
        # InvalidGrid branch exits are rolled back by their ordinary trail scope.
        grid._trail_state.dirty.all_rules = True
        raise


def propagate_once(grid: Grid) -> None:
    """Run one basic propagation pass: singles, rules, then guarantees."""
    update_known_from_candidates(grid.__setitem__, grid._candidates, grid._known)
    apply_rules(grid)
    filter_guarantees(grid)


def propagation_status(grid: Grid) -> SolveStatus:
    if not grid.is_valid:
        return SolveStatus.INVALID
    if grid.is_solved:
        return SolveStatus.SOLVED
    return SolveStatus.NONE


def propagate_basic(grid: Grid) -> SolveStatus:
    """Propagate rules and guarantees to a full fixpoint without power actions."""
    # The singles pass checks given/candidate agreement before any rule runs.
    # Keep the repeated loop guard to the inexpensive empty-domain check.
    while all(grid._candidates):
        before = propagation_snapshot(grid)
        try:
            propagate_once(grid)
        except InvalidGrid:
            return SolveStatus.INVALID
        if propagation_snapshot(grid) == before:
            break
    return propagation_status(grid)
