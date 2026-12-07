"""Host WebUI API across Gateway layouts (DESIGN.md section 12).

Since the Gateway moved to the agent-gateway repository its modules are ``agent_gateway.extensions_v2``.
JiuwenSwarm 0.2.9.beta3, released before that split, ships the same modules as
``jiuwenswarm.gateway.extensions_v2``. Only a missing ``agent_gateway`` falls back to the old layout;
any other import error is raised as it is, so a broken host install is not reported as a layout problem.

``LAYERED_APPEARANCE`` says whether ``ops.appearance.apply`` takes the colors, identity, welcome and
mascot parts (EXTV2-GW-16) or, as on 0.2.9.beta3, a single object of color fields.
"""

from __future__ import annotations

try:
    from agent_gateway.extensions_v2.webui import appearance as _appearance
    from agent_gateway.extensions_v2.webui.call_context import trusted_connection
    from agent_gateway.extensions_v2.webui.models import (
        RenderMode, RenderNode, RenderTarget, UiActionOutput, UiRenderInput,
    )
except ModuleNotFoundError as error:
    if error.name not in ("agent_gateway", "agent_gateway.extensions_v2"):
        raise
    # JiuwenSwarm before the Gateway split (0.2.9.beta3).
    from jiuwenswarm.gateway.extensions_v2.webui import appearance as _appearance
    from jiuwenswarm.gateway.extensions_v2.webui.call_context import trusted_connection
    from jiuwenswarm.gateway.extensions_v2.webui.models import (
        RenderMode, RenderNode, RenderTarget, UiActionOutput, UiRenderInput,
    )

TOKEN_NAMES = _appearance.TOKEN_NAMES
valid_color = _appearance.valid_color
#: Hosts with appearance parts define them as ``PARTS``; earlier hosts accept the color fields only.
LAYERED_APPEARANCE: bool = hasattr(_appearance, "PARTS")

__all__ = [
    "LAYERED_APPEARANCE", "TOKEN_NAMES", "RenderMode", "RenderNode", "RenderTarget", "UiActionOutput",
    "UiRenderInput", "trusted_connection", "valid_color",
]
