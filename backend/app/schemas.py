import json
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

Money = Annotated[Decimal, Field(ge=0, max_digits=16, decimal_places=2)]
Rate = Annotated[Decimal, Field(ge=0, le=1, decimal_places=8)]
Buffer = Annotated[Decimal, Field(ge=0, le=100, decimal_places=6)]
Name = Annotated[str, Field(min_length=1, max_length=150)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    @model_validator(mode="before")
    @classmethod
    def exact(cls, data):
        if isinstance(data, dict) and any(isinstance(v, float) for v in data.values()):
            raise ValueError("Przekaż liczby dziesiętne jako tekst")
        return data


def normalize_budget(data):
    """Read legacy records without modifying archived calculations."""
    if not isinstance(data, dict) or not {
        "monthly_expenses",
        "existing_debt_service",
    }.intersection(data):
        return data
    values = data.copy()
    costs = values.pop("monthly_expenses", None)
    debt = values.pop("existing_debt_service", "0")
    if "monthly_obligations" in values:
        raise ValueError("Podaj tylko łączną kwotę zobowiązań miesięcznych.")
    if isinstance(costs, float) or isinstance(debt, float):
        raise ValueError("Przekaż kwoty jako tekst.")
    from pydantic import TypeAdapter

    money = TypeAdapter(Money)
    payment = money.validate_python(debt)
    if costs is not None:
        values["monthly_obligations"] = money.validate_python(costs) + payment
    elif payment:
        raise ValueError("Uzupełnij łączną kwotę zobowiązań miesięcznych.")
    return values


class Credit(Input):
    credit_limits: Money = Decimal(0)
    living_costs: Money = Decimal(0)
    annual_income: Money | None = Field(None, gt=0)
    monthly_income: Money | None = Field(None, gt=0)
    monthly_obligations: Money | None = None

    @model_validator(mode="before")
    @classmethod
    def legacy(cls, data):
        return normalize_budget(data)

    @property
    def missing_credit_data(self):
        return self.income is None or self.monthly_obligations is None

    @property
    def income(self):
        return (
            self.annual_income / Decimal(12)
            if self.annual_income
            else self.monthly_income
        )


COUNTIES = json.loads(
    Path(__file__).with_name("counties.json").read_text(encoding="utf-8")
)


REGIONS = sorted({row["region"] for row in COUNTIES.values()})


def valid_region(name: str):
    if name.lower() not in REGIONS:
        raise ValueError("Wybierz prawidłowe województwo.")
    return name.lower()


Region = Annotated[str, AfterValidator(valid_region)]


class Client(Credit):
    member: bool = False
    home_region: Region | None = None
    farmer: bool = False
    first_name: Name | None = None
    last_name: Name | None = None
    pesel: str | None = Field(None, pattern=r"^[0-9]{11}$")
    company_name: Name | None = None
    nip: str | None = Field(None, pattern=r"^[0-9]{10}$")

    @property
    def identifier(self):
        return self.nip or self.pesel

    @property
    def label(self):
        return self.company_name or f"{self.first_name} {self.last_name}"

    @model_validator(mode="after")
    def identity(self):
        if self.farmer and (
            not self.pesel or self.nip or self.monthly_income is not None
        ):
            raise ValueError(
                "Dla rolnika indywidualnego podaj PESEL i dochód roczny zamiast miesięcznego."
            )
        if not self.farmer and self.annual_income is not None:
            raise ValueError("Dochód roczny dotyczy rolnika indywidualnego.")
        if self.company_name or self.nip:
            if not self.nip or (not self.company_name and not self.pesel):
                raise ValueError(
                    "Podaj nazwę firmy i NIP lub pełne dane właściciela JDG oraz NIP."
                )
            if self.nip == "0000000000" or sum(
                int(a) * b for a, b in zip(self.nip, (6, 5, 7, 2, 3, 4, 5, 6, 7))
            ) % 11 != int(self.nip[-1]):
                raise ValueError(
                    "Nieprawidłowy NIP. Sprawdź, czy wszystkie cyfry są zgodne z dokumentem firmy."
                )
            if not (self.first_name or self.last_name or self.pesel):
                return self
        if not (self.first_name and self.last_name and self.pesel):
            raise ValueError("Podaj imię, nazwisko i PESEL")
        digits = list(map(int, self.pesel))
        if sum(a * b for a, b in zip(digits, (1, 3, 7, 9, 1, 3, 7, 9, 1, 3, 1))) % 10:
            raise ValueError(
                "Nieprawidłowy PESEL. Sprawdź, czy wszystkie cyfry są zgodne z dokumentem tożsamości."
            )
        century, month = divmod(int(self.pesel[2:4]), 20)
        try:
            date(
                (1900, 2000, 2100, 2200, 1800)[century] + int(self.pesel[:2]),
                month,
                int(self.pesel[4:6]),
            )
        except ValueError as exc:
            raise ValueError(
                "Numer PESEL zawiera nieprawidłową datę urodzenia."
            ) from exc
        return self


BUSINESS = {"INVESTMENT", "AGRICULTURAL", "WORKING_CAPITAL"}


class Product(Input):
    members_only: bool = False
    member_margin_discount_pp: Buffer = Decimal(0)
    member_fixed_discount_pp: Buffer = Decimal(0)
    valid_from: date | None = None
    valid_until: date | None = None

    def availability(self, today):
        if self.valid_from and today < self.valid_from:
            return "PLANNED"
        if self.valid_until and today > self.valid_until:
            return "EXPIRED"
        return "ACTIVE"

    name: Name
    max_term_months: int = Field(ge=1, le=1200)
    max_amount: Money = Field(gt=0)
    product_category: Literal[
        "MORTGAGE",
        "CASH",
        "AGRICULTURAL",
        "INVESTMENT",
        "WORKING_CAPITAL",
        "CONSOLIDATION",
    ]
    min_down_payment_pct: Buffer | None = Field(None, lt=100)
    max_ratio_pct: Buffer = Field(gt=0)
    repayment: Literal["ANNUITY", "EQUAL_PRINCIPAL", "BOTH"]
    rate_type: Literal["FIXED", "VARIABLE", "BOTH"]
    fixed_pct: Buffer | None = None
    tenor: Literal["1M", "3M", "6M", "12M", "NBP"] | None = None
    margin_pp: Buffer | None = None
    variable_rate_buffer_pp: Buffer = Decimal(0)

    @property
    def ratio_type(self):
        return "DSTI" if self.product_category == "MORTGAGE" else "DTI"

    @model_validator(mode="after")
    def options(self):
        if self.rate_type == "VARIABLE" and self.member_fixed_discount_pp:
            raise ValueError("Obniżka stałego oprocentowania wymaga stopy stałej.")
        if self.member_margin_discount_pp > (self.margin_pp or Decimal(0)) or (
            self.rate_type == "FIXED" and self.member_margin_discount_pp
        ):
            raise ValueError(
                "Obniżka dla członka nie może przekraczać marży oprocentowania zmiennego."
            )
        if self.member_fixed_discount_pp > (self.fixed_pct or Decimal(0)):
            raise ValueError(
                "Obniżka dla członka nie może przekraczać stałej stopy rocznej."
            )
        if self.valid_from and self.valid_until and self.valid_from > self.valid_until:
            raise ValueError("Początek oferty nie może wypadać po jej zakończeniu.")
        if self.product_category == "MORTGAGE":
            if self.min_down_payment_pct is None:
                self.min_down_payment_pct = Decimal("20")
        elif self.min_down_payment_pct is not None:
            raise ValueError("Wkład własny dotyczy tylko kredytu hipotecznego.")
        if (self.rate_type != "VARIABLE") != (self.fixed_pct is not None):
            raise ValueError("Sprawdź oprocentowanie stałe")
        if self.rate_type == "FIXED":
            if self.tenor or self.margin_pp is not None or self.variable_rate_buffer_pp:
                raise ValueError(
                    "Stałe oprocentowanie nie wymaga stawki bazowej, marży ani bufora"
                )
        elif not self.tenor or self.margin_pp is None:
            raise ValueError("Wybierz stawkę bazową i podaj marżę")
        return self


class Policy(Input):
    area_mode: Literal["OFF", "WARN", "BLOCK"] = "OFF"
    regions: list[Region] = Field(default_factory=list, max_length=16)
    limits_enabled: bool = False
    limit_pct: Buffer = Field(default=Decimal("3"), gt=0)
    age_mode: Literal["OFF", "WARN", "BLOCK"] = "OFF"
    max_age: int = Field(default=75, ge=18, le=120)
    surplus_enabled: bool = False
    min_surplus: Money = Field(default=Decimal("500"), gt=0)

    @model_validator(mode="before")
    @classmethod
    def legacy_area(cls, data):
        if isinstance(data, dict) and "counties" in data:
            data = data.copy()
            if not isinstance(data["counties"], list) or not all(
                isinstance(k, str) and k in COUNTIES for k in data["counties"]
            ):
                raise ValueError("Sprawdź obszar działania banku.")
            data.pop("area_basis", None)
            data["regions"] = sorted(
                {COUNTIES[k]["region"] for k in data.pop("counties") if k in COUNTIES}
            )
        return data

    @model_validator(mode="after")
    def verify_area(self):
        self.regions = sorted(set(self.regions))
        if self.area_mode != "OFF" and not self.regions:
            raise ValueError("Wybierz co najmniej jedno województwo.")
        return self

    calendar: Literal["ACT_365", "ACT_360", "30_360"] = "ACT_365"


class Request(Input):
    case_id: int | None = Field(default=None, gt=0)
    client_id: int = Field(gt=0)
    product_id: int = Field(gt=0)
    down_payment: Money | None = None
    requested_amount: Money | None = Field(None, gt=0)
    mode: Literal["ASSESS", "MAXIMUM", "TARGET"] = "ASSESS"
    target_payment: Money | None = Field(None, gt=0)
    purchase_price: Money | None = Field(None, gt=0)
    frequency: Literal["MONTHLY", "QUARTERLY", "SEMIANNUAL", "ANNUAL"] = "MONTHLY"

    @property
    def step(self):
        return {"MONTHLY": 1, "QUARTERLY": 3, "SEMIANNUAL": 6, "ANNUAL": 12}[
            self.frequency
        ]

    @model_validator(mode="after")
    def consistent(self):
        if self.purchase_price is not None and self.down_payment is None:
            raise ValueError("Podaj kwotę wkładu własnego.")
        if self.term_months % self.step:
            raise ValueError(f"Okres musi być wielokrotnością {self.step} mies.")
        if (self.mode == "TARGET") != (self.target_payment is not None):
            raise ValueError("Sprawdź oczekiwaną ratę.")
        if self.purchase_price is not None:
            if self.mode != "ASSESS" or self.down_payment >= self.purchase_price:
                raise ValueError("Wkład musi być niższy od ceny zakupu.")
            amount = self.purchase_price - self.down_payment
            if self.requested_amount is not None and self.requested_amount != amount:
                raise ValueError(
                    "Kwota kredytu musi odpowiadać cenie pomniejszonej o wkład."
                )
            self.requested_amount = amount
        if (self.mode == "ASSESS") != (self.requested_amount is not None):
            raise ValueError("Sprawdź kwotę kredytu i tryb obliczeń.")
        return self

    term_months: int = Field(ge=1, le=1200)
    start_date: date = Field(default_factory=date.today, le=date(9899, 12, 31))
    overrides: Credit | None = None
    rate_type: Literal["FIXED", "VARIABLE"]
    repayment: Literal["ANNUITY", "EQUAL_PRINCIPAL"]
