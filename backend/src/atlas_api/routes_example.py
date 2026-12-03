"""Pre-computed example (input, mask, uncertainty) for the demo page."""

from datetime import timedelta

from fastapi import APIRouter, HTTPException, Request

router = APIRouter(prefix="/api")

GET_EXPIRES = timedelta(hours=1)
EXAMPLE_NAME = "im4"


@router.get("/example")
def example(request: Request) -> dict:
    st = request.app.state
    prefix = st.settings.example_prefix
    if not all(
        st.blobs.exists(prefix + n) for n in ("input.nii.gz", "mask.nii.gz", "uncertainty.nii.gz")
    ):
        raise HTTPException(404, detail="example_unavailable")

    def url(obj: str, name: str) -> str:
        return st.blobs.signed_get_url(prefix + obj, GET_EXPIRES, download_name=name)

    return {
        "input_url": url("input.nii.gz", f"{EXAMPLE_NAME}.nii.gz"),
        "mask_url": url("mask.nii.gz", f"{EXAMPLE_NAME}_mask.nii.gz"),
        "uncertainty_url": url("uncertainty.nii.gz", f"{EXAMPLE_NAME}_uncertainty.nii.gz"),
    }
