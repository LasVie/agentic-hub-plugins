"""Keep the host's data root away from the real ``~/.jiuwenswarm``.

``agent_gateway.common.paths`` moves the legacy data layout into ``profile/`` the first time it is
imported (agent-gateway 58b841db), and the test modules import the host while pytest collects them,
before any fixture runs. The private home is therefore installed here, at conftest import time.
"""

import os
import tempfile

_home = tempfile.TemporaryDirectory(prefix="workswarm-theme-test-home-")
for _name, _value in {
    "HOME": _home.name,
    "USERPROFILE": _home.name,
    "JIUWENSWARM_HOME": _home.name,
    "JIUWENSWARM_DATA_DIR": os.path.join(_home.name, ".jiuwenswarm"),
}.items():
    os.environ[_name] = _value


def pytest_unconfigure(config):
    _home.cleanup()
