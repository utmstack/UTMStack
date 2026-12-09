"""Native smoke tests of the shipped, single-role response commands on disposable CI hosts."""
import os
import platform
import secrets
import subprocess
import tempfile
from pathlib import Path

import yaml

if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.environ.get("CI") != "true":
    raise SystemExit("This test provisions accounts and firewall rules on a disposable GitHub-hosted runner.")

system = {"Darwin": "macos", "Linux": "linux", "Windows": "windows"}[platform.system()]
address = "192.0.2.174"
users = ["lo" + secrets.token_hex(5) for _ in range(3)]
users[1] = "lo'" + secrets.token_hex(4)
password = secrets.token_hex(18) + "a6!D"


def command(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, **kwargs)


def powershell(script, user=""):
    # Actions starts the Python step from pwsh 7. The endpoint agent runs Windows
    # PowerShell 5.1, whose native modules must resolve from its own PSModulePath.
    environment = dict(os.environ)
    environment.pop("PSModulePath", None)
    environment.pop("PSMODULEPATH", None)
    command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
            "$ErrorActionPreference='Stop'; " + script, env={**environment, "QA_PASSWORD": password, "QA_USER": user})


def response(filename, field, value):
    flow, = yaml.safe_load((Path("definitions/soar") / filename).read_text(encoding="utf-8"))
    root, = flow["roots"]
    node = flow["nodes"][root]
    token = "$(alert." + field + ")"
    script = node["command"]
    assert node["platform"] == system and token in script
    replacement = "''" if system == "windows" else r"'\''"
    literal = "'" + value.replace("'", replacement) + "'"
    script = script.replace(token, literal)
    assert "$(alert." not in script
    if system == "windows":
        powershell(script)
    else:
        command("sudo", "/bin/sh", "-ec", script)


def create_user(user):
    if system == "windows":
        powershell("New-LocalUser -Name $env:QA_USER -Password (ConvertTo-SecureString $env:QA_PASSWORD -AsPlainText -Force) | Out-Null", user)
    elif system == "macos":
        # macOS restricts the primary UNIX short name. Directory accounts can
        # also authenticate with a secondary RecordName.
        short_name = user.replace("'", "")
        command("sudo", "sysadminctl", "-addUser", short_name, "-password", password)
        if short_name != user:
            command("sudo", "dscl", "/Local/Default", "-append", "/Users/" + short_name, "RecordName", user)
    else:
        command("sudo", "useradd", "--badname", user)
        command("sudo", "chpasswd", input=f"{user}:{password}\n")


def check_user(user, enabled):
    if system == "windows":
        expected = "$true" if enabled else "$false"
        powershell(f"if ((Get-LocalUser -Name $env:QA_USER).Enabled -ne {expected}) {{throw 'Unexpected account state'}}", user)
    elif system == "macos":
        # Use a real password authentication against the local node.
        result = subprocess.run(["dscl", "/Local/Default", "-authonly", user, password], capture_output=True)
        assert (result.returncode == 0) == enabled, f"Unexpected account state for {user}"
    else:
        record = command("sudo", "getent", "shadow", user, capture_output=True).stdout.strip().split(":")
        assert (not record[1].startswith("!") and record[7] != "1") == enabled
        if not enabled:
            assert record[7] == "1" and record[1].startswith("!")


def check_firewall():
    if system == "macos":
        # Provision the prerequisites declared by the playbook on this disposable VM.
        with tempfile.TemporaryDirectory() as temp:
            config = Path(temp, "pf.conf")
            config.write_text(Path("/etc/pf.conf").read_text() + "\ntable <utmstack_block> persist\n"
                              "block drop in quick from <utmstack_block> to any\n"
                              "block drop out quick from any to <utmstack_block>\n")
            command("sudo", "pfctl", "-f", str(config))
            command("sudo", "pfctl", "-E")
    for addr in [address, "2001:db8::174"]:
        for _ in range(2):
            response("iocMatch-" + system + "-host-block-ip.yaml", "adversary.ip", addr)
        if system == "macos":
            entries = command("sudo", "pfctl", "-t", "utmstack_block", "-T", "show", capture_output=True).stdout.split()
            assert entries.count(addr) == 1
        elif system == "windows":
            for direction in ["Inbound", "Outbound"]:
                powershell(f"$rule=Get-NetFirewallRule -Name 'UTMStack-Block-{addr}-{direction}';"
                           f"if ($rule.Action -ne 'Block' -or $rule.Enabled -ne 'True' -or $rule.Direction -ne '{direction}'"
                           f" -or (Get-NetFirewallAddressFilter -AssociatedNetFirewallRule $rule).RemoteAddress -notcontains '{addr}')"
                           "{ throw 'Unexpected firewall rule' }")
        else:
            tool = "ip6tables" if ":" in addr else "iptables"
            for chain, side in [("INPUT", "-s"), ("OUTPUT", "-d")]:
                command("sudo", tool, "-C", chain, side, addr, "-j", "DROP")


if __name__ == "__main__":
    print(f"::add-mask::{password}", flush=True)
    for user in users:
        create_user(user)
        check_user(user, True)
    for index, role in enumerate(["adversary", "target"]):
        response(f"{system}-disable-{role}-user.yaml", role + ".user", users[index])
        for i, user in enumerate(users):
            check_user(user, i > index)
    print("Both role bindings disabled the selected local account. The control account stayed active.", flush=True)
    check_firewall()
    print("Confirmed the installed IPv4 and IPv6 blocks after repeat execution.", flush=True)
