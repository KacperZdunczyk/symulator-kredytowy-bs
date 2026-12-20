import csv
from io import StringIO

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select

from .schemas import Client, normalize_budget

FIELD_ERRORS = {
    "name": "Podaj nazwę produktu (maksymalnie 150 znaków).",
    "first_name": "Podaj imię klienta.",
    "last_name": "Podaj nazwisko klienta.",
    "company_name": "Sprawdź nazwę firmy.",
    "max_ratio_pct": "Podaj limit DTI lub DSTI większy od 0% i nie większy niż 100%.",
    "max_amount": "Podaj dodatnią maksymalną kwotę kredytu z dokładnością do grosza.",
    "max_term_months": "Maksymalny okres kredytowania musi wynosić od 1 do 1200 miesięcy.",
    "min_down_payment_pct": "Minimalny wkład własny musi wynosić od 0% do poniżej 100%.",
    "down_payment": "Podaj nieujemną kwotę wkładu własnego z dokładnością do grosza.",
    "valid_from": "Sprawdź datę rozpoczęcia oferty.",
    "valid_until": "Sprawdź datę zakończenia oferty.",
    "start_date": "Sprawdź datę wypłaty kredytu.",
    "product_category": "Sprawdź kategorię produktu.",
    "tenor": "Wybierz prawidłową stawkę bazową.",
    "repayment": "Sprawdź rodzaj rat.",
    "rate_type": "Sprawdź rodzaj oprocentowania.",
    "monthly_income": "Podaj dodatni miesięczny dochód netto z dokładnością do grosza.",
    "annual_income": "Podaj dodatni roczny dochód netto z dokładnością do grosza.",
    "monthly_obligations": "Podaj nieujemną kwotę zobowiązań miesięcznych z dokładnością do grosza.",
    "living_costs": "Podaj nieujemne koszty utrzymania z dokładnością do grosza.",
    "credit_limits": "Podaj nieujemną sumę limitów z dokładnością do grosza.",
    "fixed_pct": "Oprocentowanie stałe musi wynosić od 0% do 100%.",
    "margin_pp": "Podaj marżę od 0 do 100 p.p.",
    "variable_rate_buffer_pp": "Podaj bufor bezpieczeństwa od 0 do 100 p.p.",
    "member_fixed_discount_pp": "Sprawdź obniżkę oprocentowania stałego dla członków.",
    "member_margin_discount_pp": "Sprawdź obniżkę marży dla członków.",
}


def customer_index(db, table):
    """Keep both identifiers for sole proprietors, including rows in this batch."""
    index = {}
    for row_id, pesel, nip in db.execute(
        select(table.id, table.data["pesel"].as_string(), table.data["nip"].as_string())
    ):
        for value in (pesel, nip):
            if value:
                index[value] = row_id if value not in index else None
    return index


def describe(error):
    messages = []
    for item in error.errors():
        field = item["loc"][-1] if item["loc"] else ""
        if field in ("nip", "pesel"):
            messages.append(
                "NIP musi składać się z 10 cyfr."
                if field == "nip"
                else "PESEL musi składać się z 11 cyfr."
            )
        elif field in FIELD_ERRORS:
            messages.append(FIELD_ERRORS[field])
        elif item["type"] == "extra_forbidden":
            messages.append(f"Nieznana kolumna lub pole „{field}”.")
        else:
            messages.append(item["msg"].removeprefix("Value error, "))
    return " • ".join(messages)


def import_rows(db, table, schema, key, raw, preview):
    if len(raw) > 50_000_000:
        raise HTTPException(413, "Limit pliku to 50 MB")
    try:
        text = raw.decode("utf-8-sig")
        delimiter = ";" if ";" in text.partition("\n")[0] else ","
        reader = csv.DictReader(StringIO(text), delimiter=delimiter, strict=True)
        headers = reader.fieldnames or []
        required = {k for k, v in schema.model_fields.items() if v.is_required()}
        if schema is Client and not (
            {"pesel", "first_name", "last_name"} <= set(headers)
            or {"company_name", "nip"} <= set(headers)
        ):
            raise HTTPException(
                422, "Wymagane imię, nazwisko i PESEL lub nazwa firmy i NIP"
            )
        if not required.issubset(headers) or len(headers) != len(set(headers)):
            raise HTTPException(
                422, "Sprawdź nagłówki. Wymagane: " + ", ".join(sorted(required))
            )
        report = dict(created=0, updated=0, errors=[], rows=[], preview=preview)
        identities = customer_index(db, table) if schema is Client else {}
        for row in reader:
            try:
                if None in row:
                    raise ValueError("Nadmiar kolumn")
                values = {
                    k: v.strip().replace(",", ".")
                    if k
                    in {
                        "annual_income",
                        "living_costs",
                        "credit_limits",
                        "monthly_income",
                        "monthly_obligations",
                        "monthly_expenses",
                        "existing_debt_service",
                        "max_amount",
                        "max_ratio_pct",
                        "min_down_payment_pct",
                        "member_margin_discount_pp",
                        "member_fixed_discount_pp",
                        "fixed_pct",
                        "margin_pp",
                        "interest_rate",
                        "variable_rate_buffer_pp",
                    }
                    else v.strip()
                    for k, v in row.items()
                    if v and v.strip()
                }

                if schema is Client:
                    values = normalize_budget(values)
                obj = schema.model_validate(values)
                identifier = getattr(obj, key)
                if schema is Client:
                    hits = {
                        identities[k] for k in (obj.pesel, obj.nip) if k in identities
                    }
                    if len(hits) > 1 or None in hits:
                        raise ValueError(
                            "PESEL lub NIP wskazuje na różne kartoteki. Sprawdź dane klienta."
                        )
                    record = db.get(table, hits.pop()) if hits else None
                else:
                    record = db.scalar(select(table).where(table.key == identifier))
                action = "updated" if record else "created"
                if record and schema is Client:
                    if any(
                        record.data.get(k)
                        and values.get(k)
                        and record.data[k] != values[k]
                        for k in ("pesel", "nip")
                    ):
                        raise ValueError(
                            "PESEL lub NIP różni się od danych w kartotece. Zweryfikuj klienta przed zmianą."
                        )
                    obj = schema.model_validate(
                        {
                            k: v
                            for k, v in normalize_budget(record.data).items()
                            if k in schema.model_fields
                        }
                        | values
                    )
                    record.key = obj.identifier
                if record and schema is not Client:
                    # An older CSV without date columns must not reactivate an expired offer.
                    for field in (
                        "valid_from",
                        "valid_until",
                        "members_only",
                        "member_margin_discount_pp",
                        "member_fixed_discount_pp",
                    ):
                        if field not in headers and record.data.get(field):
                            values[field] = record.data[field]
                    obj = schema.model_validate(values)
                if not record:
                    record = table(key=identifier)
                    db.add(record)
                record.data = obj.model_dump(mode="json")
                db.flush()
                if schema is Client:
                    for value in (obj.pesel, obj.nip):
                        if value:
                            identities[value] = record.id
                report[action] += 1
                if len(report["rows"]) < 100:
                    report["rows"].append(
                        dict(
                            line=reader.line_num,
                            action=action,
                            **record.data,
                            missing_credit_data=getattr(
                                obj, "missing_credit_data", False
                            ),
                        )
                    )
            except (ValidationError, ValueError) as error:
                report["errors"].append(
                    dict(
                        line=reader.line_num,
                        message=describe(error)
                        if isinstance(error, ValidationError)
                        else str(error),
                    )
                )
        if preview:
            db.rollback()
        else:
            db.commit()
        return report
    except (UnicodeError, csv.Error) as error:
        raise HTTPException(422, "Sprawdź CSV i kodowanie UTF-8") from error
