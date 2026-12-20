import os

from sqlalchemy import JSON, ForeignKey, String, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from sqlalchemy.engine import make_url

url = make_url(os.environ["DATABASE_URL"])
if url.get_backend_name() in ("postgres", "postgresql"):
    url = url.set(drivername="postgresql+psycopg")
    url = url.update_query_dict({"sslmode":"require", "connect_timeout":"15"})
elif not (url.get_backend_name() == "sqlite" and os.getenv("CLOUD_TEST") == "1" and not os.getenv("RENDER")):
    raise RuntimeError("Wymagana baza PostgreSQL. Sprawdź DATABASE_URL.")
engine = create_engine(url, pool_pre_ping=True, hide_parameters=True)


class Base(DeclarativeBase):
    pass


class Document:
    id: Mapped[int] = mapped_column(primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)


class Customer(Document, Base):
    __tablename__ = "clients"
    key: Mapped[str] = mapped_column(String(11), unique=True)


class Offer(Document, Base):
    __tablename__ = "products"
    key: Mapped[str] = mapped_column(String(150), unique=True)


class Settings(Document, Base):
    __tablename__ = "settings"


class Simulation(Document, Base):
    __tablename__ = "simulations"


def session():
    with Session(engine) as db:
        yield db


class Administrator(Document, Base):
    __tablename__ = "administrator"


class Variant(Base):
    """Missing mapping denotes a standalone result from a previous version."""

    __tablename__ = "simulation_variants"
    simulation_id: Mapped[int] = mapped_column(
        ForeignKey("simulations.id"), primary_key=True
    )
    case_id: Mapped[int] = mapped_column(ForeignKey("simulations.id"), index=True)
