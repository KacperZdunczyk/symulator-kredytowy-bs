"""Credit assessment. Rates ending in _pct are percentages, _pp are points."""

from calendar import monthrange
from datetime import date
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, localcontext
from decimal import Decimal as D

from .schemas import BUSINESS


def add_months(start, months):
    year, m = divmod(start.year * 12 + start.month - 1 + months, 12)
    return date(year, m + 1, min(start.day, monthrange(year, m + 1)[1]))


def birth_date(pesel):
    if not pesel:
        return None
    century, month = divmod(int(pesel[2:4]), 20)
    return date(
        (1900, 2000, 2100, 2200, 1800)[century] + int(pesel[:2]), month, int(pesel[4:6])
    )


def retirement_notice(pesel, start, end):
    if not pesel:
        return None
    birth = birth_date(pesel)
    age = 65 if int(pesel[9]) % 2 else 60
    threshold = add_months(birth, age * 12)
    if start <= threshold <= end:
        return f"Wnioskodawca osiągnie powszechny wiek emerytalny ({age} lat) w okresie spłaty, {threshold:%d.%m.%Y}. Obliczenia nie uwzględniają możliwej zmiany dochodu po przejściu na emeryturę."
    return None


def day_counts(start, months, calendar, step=1):
    previous = start
    for i in range(step, months + 1, step):
        current = add_months(start, i)
        if calendar == "30_360":
            yield D(30 * step), 360
        else:
            yield D((current - previous).days), 365 if calendar == "ACT_365" else 360
        previous = current


def periods(start, months, calendar, step=1):
    for days, year in day_counts(start, months, calendar, step):
        yield days / year


def interest_due(balance, rate, period):
    # Versions 5–7 stored results computed with a pre-divided year fraction.
    if isinstance(period, D):
        return cents(balance * rate * period)
    days, year = period
    return cents(balance * rate * days / year)


def annuity_factor(rate, periods):
    discount = D(1)
    total = D(0)
    for period in periods:
        f = period if isinstance(period, D) else period[0] / period[1]
        discount /= 1 + rate * f
        total += discount
    return 1 / total


def cents(value):
    return value.quantize(D("0.01"), rounding=ROUND_HALF_UP)


CENT = D("0.01")


def principal_parts(amount, count):
    whole, remainder = divmod(int(amount * 100), count)
    for i in range(count):
        yield D(whole + (i < remainder)) / 100


def within_payment(amount, rate, days, mode, cap):
    # Work in posted cents. Even the final balancing payment must fit the cap.
    balance = amount
    if mode == "ANNUITY":
        for i, f in enumerate(days):
            if balance > cap * (len(days) - i):
                return False
            balance += interest_due(balance, rate, f) - cap
            if balance <= 0:
                return True
        return False
    for part, f in zip(principal_parts(amount, len(days)), days):
        if part + interest_due(balance, rate, f) > cap:
            return False
        balance -= part
    return True


def peak(amount, rate, days, mode):
    if mode == "EQUAL_PRINCIPAL":
        balance = amount
        maximum = D(0)
        for part, f in zip(principal_parts(amount, len(days)), days):
            maximum = max(maximum, part + interest_due(balance, rate, f))
            balance -= part
        return maximum
    payment = cents(amount * annuity_factor(rate, days))
    while not within_payment(amount, rate, days, mode, payment):
        payment += CENT
    while payment > CENT and within_payment(amount, rate, days, mode, payment - CENT):
        payment -= CENT
    return payment


def area_check(client, policy):
    if policy.area_mode == "OFF":
        return dict(area_status="OFF", area_blocked=False, area_notice=None)
    if client.home_region in policy.regions:
        return dict(
            area_status="IN",
            area_blocked=False,
            area_notice="Klient spełnia kryterium obszaru działania banku.",
        )
    missing = not client.home_region
    notice = (
        "Brak danych do weryfikacji obszaru działania banku."
        if missing
        else "Województwo zamieszkania lub siedziby jest poza obszarem działania banku."
    )
    blocked = policy.area_mode == "BLOCK"
    return dict(
        area_status="MISSING" if missing else "OUT",
        area_blocked=blocked,
        area_notice=notice
        + (
            " Symulacja zablokowana."
            if blocked
            else " Wymagana weryfikacja przez doradcę."
        ),
    )


def validate_access(client, product, policy):
    if product.members_only and not client.member:
        raise ValueError("Produkt jest dostępny wyłącznie dla członków banku.")
    area = area_check(client, policy)
    if area["area_blocked"]:
        raise ValueError(area["area_notice"])
    return area


def annual_rates(product, base_pct=None, member=False):
    if base_pct is None:
        reduction = product.member_fixed_discount_pp if member else D(0)
        return dict(
            nominal_pct=product.fixed_pct - reduction,
            buffer_pp=D(0),
            member_discount_pp=reduction,
        )
    reduction = product.member_margin_discount_pp if member else D(0)
    margin = product.margin_pp - reduction
    nominal = base_pct + margin
    buffer = product.variable_rate_buffer_pp
    return dict(
        nominal_pct=nominal,
        buffer_pp=buffer,
        stressed_pct=nominal + buffer,
        member_discount_pp=reduction,
        effective_margin_pp=margin,
    )


def evaluate(c, p, policy, req, base_pct=None):
    with localcontext() as ctx:
        ctx.prec = 48
        area = validate_access(c, p, policy)
        result = _evaluate(c, p, policy, req, base_pct)
        result.update(area)
        end = add_months(req.start_date, req.term_months)
        result["end_date"] = end.isoformat()
        result["retirement_notice"] = retirement_notice(c.pesel, req.start_date, end)
        return result


def fmt(value):
    return f"{value:,.2f}".replace(",", " ").replace(".", ",")


def _evaluate(c, p, policy, req, base_pct):
    if req.step != 1 and p.product_category != "AGRICULTURAL":
        raise ValueError("Inna częstotliwość spłat dotyczy kredytów rolniczych.")
    farm = c.farmer and p.product_category == "AGRICULTURAL"
    if not farm and not (c.nip if p.product_category in BUSINESS else c.pesel):
        raise ValueError("Produkt jest niedostępny dla tego rodzaju klienta.")
    mortgage = p.product_category == "MORTGAGE"
    if mortgage and req.down_payment is None:
        raise ValueError("Podaj wniesiony wkład własny w złotych.")
    if not mortgage and req.down_payment is not None:
        raise ValueError("Wkład własny dotyczy tylko kredytu hipotecznego.")
    for k in ("rate_type", "repayment"):
        if getattr(p, k) not in ("BOTH", getattr(req, k)):
            raise ValueError("Produkt nie obsługuje tego wariantu")
    variable = req.rate_type == "VARIABLE"
    if variable and base_pct is None:
        raise ValueError("Brak stawki bazowej.")
    rates = annual_rates(p, base_pct if variable else None, c.member)
    nominal = rates["nominal_pct"] / 100
    stress = rates.get("stressed_pct", rates["nominal_pct"]) / 100

    n, step = req.term_months, req.step
    amount = req.requested_amount
    price = req.purchase_price
    down = req.down_payment
    ceiling = p.max_amount
    reasons = []
    info = dict(
        **rates,
        frequency=req.frequency,
        period_months=step,
        alternatives=[],
        suggestions=[],
        amount=amount,
    )
    if amount and amount > p.max_amount:
        reasons.append(f"Maksymalna kwota kredytu wynosi {fmt(p.max_amount)} zł.")
    if mortgage:
        pct = p.min_down_payment_pct
        if price:
            ceiling = min(ceiling, price * (100 - pct) / 100)
        elif pct:
            ceiling = min(ceiling, down * (100 - pct) / pct)
    max_term = p.max_term_months
    if policy.age_mode != "OFF" and c.pesel:
        cutoff = add_months(birth_date(c.pesel), policy.max_age * 12)
        info["age_deadline"] = cutoff.isoformat()
        months = (
            (cutoff.year - req.start_date.year) * 12
            + cutoff.month
            - req.start_date.month
        )
        if months > 0 and add_months(req.start_date, months) > cutoff:
            months -= 1
        if policy.age_mode == "BLOCK":
            max_term = max(0, min(months, max_term)) // step * step
        if n > months:
            message = f"Ostatnia rata wypada po {policy.max_age}. urodzinach klienta ({cutoff:%d.%m.%Y})."
            if policy.age_mode == "WARN":
                info["age_notice"] = message
            else:
                reasons.append(message)
    max_term = max_term // step * step
    if n > p.max_term_months:
        reasons.append(f"Maksymalny okres produktu to {p.max_term_months} mies.")
    if n > max_term:
        if req.step > 1 and n > p.max_term_months:
            reasons.append(
                f"Przy tej częstotliwości spłat można wybrać najwyżej {max_term} mies."
            )
        if max_term and not c.missing_credit_data:
            shorter = _evaluate(
                c, p, policy, req.model_copy(update={"term_months": max_term}), base_pct
            )
            if shorter["status"] == "ELIGIBLE":
                label = f"Skróć okres do {max_term} mies."
                info["suggestions"].append(label)
                info["alternatives"].append(dict(label=label, term_months=max_term))
        return dict(**info, status="NOT_ELIGIBLE", reasons=reasons)
    if c.missing_credit_data:
        return dict(
            **info,
            status="NOT_ELIGIBLE" if reasons else "CONDITIONAL",
            reasons=reasons + ["Uzupełnij dochód netto i zobowiązania finansowe."],
        )

    days = list(day_counts(req.start_date, max_term, policy.calendar, step))
    count = n // step

    current = days[:count]
    annual = c.annual_income if c.farmer else c.monthly_income * 12
    income = annual * step / 12
    charge = (
        cents(c.credit_limits * policy.limit_pct / 100)
        if policy.limits_enabled
        else D(0)
    )
    obligations = (c.monthly_obligations + charge) * step
    minimum = policy.min_surplus * step if policy.surplus_enabled else D(0)
    if policy.limits_enabled:
        info["limit_charge"] = charge * step
    if policy.surplus_enabled:
        info["required_surplus"] = minimum
    living = c.living_costs * step
    available = income - living - obligations
    limit = annual * step * p.max_ratio_pct / 1200
    capacity = max(
        D(0),
        min(limit - obligations, available - minimum).quantize(
            D("0.01"), rounding=ROUND_FLOOR
        ),
    )
    info.update(
        period_income=cents(income),
        expenses=cents(obligations),
        living_costs=cents(living),
        available=cents(available),
        max_payment=capacity,
    )

    def fits(principal):
        return within_payment(principal, stress, current, req.repayment, capacity) and (
            req.target_payment is None
            or within_payment(
                principal, nominal, current, req.repayment, req.target_payment
            )
        )

    low, high = 0, int(ceiling * 100) if capacity else 0
    while low < high:
        mid = (low + high + 1) // 2
        if fits(D(mid) / 100):
            low = mid
        else:
            high = mid - 1
    maximum = cents(D(low) / 100)
    info["max_available"] = maximum
    if amount is None:
        amount = maximum
        info["amount"] = amount
        if not amount:
            if obligations >= limit:
                reasons.append(f"Zobowiązania wykorzystują cały limit {p.ratio_type}.")
            if available <= minimum:
                reasons.append(
                    "Brak środków na ratę po zabezpieczeniu wymaganej nadwyżki."
                    if minimum
                    else "Brak środków na ratę po pokryciu kosztów i zobowiązań."
                )
            if mortgage and ceiling < CENT:
                reasons.append(
                    "Wkład własny jest zbyt niski, aby wyznaczyć kwotę kredytu."
                )
            return dict(
                **info,
                status="NOT_ELIGIBLE",
                reasons=reasons
                or ["Przy podanym limicie raty brak dostępnej kwoty kredytu."],
            )
    if mortgage:
        value = price or amount + down
        required = (
            price * pct / 100 if price else amount * pct / (100 - pct)
        ).quantize(D("0.01"), rounding=ROUND_CEILING)
        info.update(
            required_down_payment=required,
            down_payment_pct=cents(100 * down / value),
            ltv_pct=cents(100 * amount / value),
            purchase_price=value,
        )
        if down < required:
            reasons.append(
                f"Za niski wkład własny. Wymagane minimum wynosi {fmt(required)} zł."
            )
    payment = peak(amount, stress, current, req.repayment)
    if stress != nominal and req.repayment == "ANNUITY":
        check_coverage(amount, stress, current, payment)
    service = obligations + payment
    if service > limit:
        reasons.append("Przekroczono limit " + p.ratio_type)
        if cents(service / income * 100) <= p.max_ratio_pct:
            excess = (service - limit).quantize(CENT, rounding=ROUND_CEILING)
            reasons[-1] += (
                f" o {fmt(excess)} zł. Porównanie poprzedza zaokrąglenie wskaźnika."
            )
    if minimum and available - payment < minimum:
        gap = (minimum - available + payment).quantize(CENT, rounding=ROUND_CEILING)
        reasons.append(f"Do wymaganej nadwyżki po spłacie raty brakuje {fmt(gap)} zł.")
    elif payment > available:
        reasons.append("Brak środków na ratę po uwzględnieniu kosztów utrzymania.")

    def propose(label, months, **changes):
        info["suggestions"].append(label)
        info["alternatives"].append(dict(label=label, term_months=months, **changes))

    if reasons and maximum > 0 and amount > maximum:
        if price:
            propose(
                f"Zwiększ wkład o {fmt(amount - maximum)} zł do {fmt(price - maximum)} zł przy tej samej cenie zakupu",
                n,
                down_payment=price - maximum,
            )
        else:
            propose(
                f"Maksymalna kwota przy okresie {n} mies. to {fmt(maximum)} zł",
                n,
                requested_amount=maximum,
            )
    if count < len(days) and amount <= ceiling and payment > capacity and capacity > 0:
        lo, hi = count + 1, len(days)
        if within_payment(amount, stress, days[:hi], req.repayment, capacity):
            while lo < hi:
                mid = (lo + hi) // 2
                if within_payment(amount, stress, days[:mid], req.repayment, capacity):
                    hi = mid
                else:
                    lo = mid + 1
            if req.repayment != "ANNUITY" or all(
                covers_interest(
                    amount,
                    rate,
                    days[:lo],
                    peak(amount, rate, days[:lo], req.repayment),
                )
                for rate in {nominal, stress}
            ):
                propose(
                    f"Wydłuż okres do {lo * step} mies. bez zmiany kwoty", lo * step
                )
    ratio = service / income
    rows = schedule(amount, req, policy, rates["nominal_pct"])
    interest = sum(row["interest"] for row in rows)
    return dict(
        **info,
        status="NOT_ELIGIBLE" if reasons else "ELIGIBLE",
        reasons=reasons or ["Rata mieści się w budżecie i limitach produktu."],
        payment_count=count,
        total_interest=interest,
        total_paid=amount + interest,
        nominal_payment=max(row["payment"] for row in rows),
        stressed_payment=payment,
        reserve=capacity - payment,
        ratio_type=p.ratio_type,
        ratio=ratio,
        ratio_pct=cents(ratio * 100),
        max_ratio_pct=p.max_ratio_pct,
        disposable_income=cents(available - payment),
    )


def covers_interest(balance, rate, days, payment):
    for period in days:
        interest = interest_due(balance, rate, period)
        if interest > payment:
            return False
        balance -= payment - interest
        if balance <= 0:
            break
    return True


def check_coverage(amount, rate, days, installment):
    if not covers_interest(amount, rate, days, installment):
        raise ValueError(
            "Rata równa nie pokrywa odsetek w każdym okresie. "
            "Skróć okres kredytowania lub wybierz raty malejące."
        )


def schedule(amount, req, policy, nominal_pct, *, version=8):
    with localcontext() as ctx:
        ctx.prec = 48
        rate = nominal_pct / 100
        calendar = day_counts if version >= 8 else periods
        days = list(
            calendar(req.start_date, req.term_months, policy.calendar, req.step)
        )
        installment = peak(amount, rate, days, req.repayment)
        if version >= 8 and req.repayment == "ANNUITY":
            check_coverage(amount, rate, days, installment)
        parts = principal_parts(amount, len(days))
        rows = []
        balance = amount
        for i, f in enumerate(days, 1):
            interest = interest_due(balance, rate, f)
            if i == len(days):
                principal = balance
            elif req.repayment == "ANNUITY":
                principal = min(balance, installment - interest)
            else:
                principal = next(parts)
            balance -= principal
            rows.append(
                dict(
                    number=i,
                    date=add_months(req.start_date, i * req.step).isoformat(),
                    principal=principal,
                    interest=interest,
                    payment=principal + interest,
                    balance=balance,
                )
            )
        return rows
