from backend.types import Area


def subtract_area(source: Area, cutter: Area) -> list[Area]:
    """Subtract a half-open rectangle from another, returning up to four pieces."""
    sx1, sy1 = source["x"], source["y"]
    sx2, sy2 = sx1 + source["width"], sy1 + source["height"]
    ix1, iy1 = max(sx1, cutter["x"]), max(sy1, cutter["y"])
    ix2 = min(sx2, cutter["x"] + cutter["width"])
    iy2 = min(sy2, cutter["y"] + cutter["height"])
    if ix1 >= ix2 or iy1 >= iy2:
        return [source.copy()]
    pieces = [
        {"x": sx1, "y": sy1, "width": sx2 - sx1, "height": iy1 - sy1},
        {"x": sx1, "y": iy2, "width": sx2 - sx1, "height": sy2 - iy2},
        {"x": sx1, "y": iy1, "width": ix1 - sx1, "height": iy2 - iy1},
        {"x": ix2, "y": iy1, "width": sx2 - ix2, "height": iy2 - iy1},
    ]
    return [piece for piece in pieces if piece["width"] > 0 and piece["height"] > 0]
