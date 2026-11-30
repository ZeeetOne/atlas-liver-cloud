"""Exception domain; pesan berbahasa Indonesia dan aman ditampilkan ke user."""


class AtlasSegError(Exception):
    """Basis semua error domain segmentasi."""


class UnsupportedCheckpointError(AtlasSegError):
    """Checkpoint tidak dikenali atau arsitekturnya tidak didukung."""


class InvalidInputError(AtlasSegError):
    """Input MRI tidak valid (rusak, bukan 3D, kosong, dll.)."""
