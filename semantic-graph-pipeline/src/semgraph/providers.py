"""Frozen-model backend adapters. Synthetic and live modes never fall back to each other."""
from __future__ import annotations

import json
import http.client
import os
import re
import socket
import time
from collections.abc import Mapping
from typing import Any, Protocol
from urllib import error, parse, request

TASKS = ("extract", "normalize", "probes", "candidates", "controls", "edit_review", "judge", "audit")
_RETRYABLE_HTTP = {408, 409, 425, 429, 500, 502, 503, 504}
_ENV_REFERENCE = re.compile(r"^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$")


class ProviderError(RuntimeError):
    """Safe, operator-readable error; never contains credentials or raw server text."""


class ProviderConfigurationError(ProviderError):
    """Invalid/missing configuration, with no network request attempted."""


class ProviderTransportError(ProviderError):
    """Network or HTTP failure after the configured transport retry policy."""


class ProviderResponseError(ProviderError):
    """Malformed or refused model response; schema retries belong to orchestration."""


class _NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Credentials belong to the explicitly configured endpoint only.
        return None


class Provider(Protocol):
    identity: dict[str, Any]
    synthetic: bool

    def complete(self, task: str, payload: dict, system_prompt: str) -> dict:
        ...


def _check_call(task: str, payload: dict, system_prompt: str) -> None:
    if task not in TASKS:
        raise ProviderConfigurationError("Unknown pipeline task.")
    if not isinstance(payload, dict):
        raise ProviderConfigurationError("Task payload must be a JSON object.")
    if not isinstance(system_prompt, str) or not system_prompt.strip():
        raise ProviderConfigurationError("A nonempty maintained system prompt is required.")
    if not system_prompt.isascii():
        raise ProviderConfigurationError("Maintained pipeline prompts must be ASCII English text.")


def _resolve_env(value: Any, env: Mapping[str, str], field: str) -> Any:
    if not isinstance(value, str):
        return value
    match = _ENV_REFERENCE.fullmatch(value)
    if match:
        resolved = env.get(match.group(1), "")
        if not resolved or not resolved.strip():
            raise ProviderConfigurationError(f"Required environment-backed {field} is missing.")
        return resolved.strip()
    if "${" in value:
        raise ProviderConfigurationError("Environment references must occupy the complete value.")
    return value


def normalize_endpoint(base_url: str) -> str:
    """Accept a host, API prefix, or complete Chat Completions URL, without secrets."""
    if not isinstance(base_url, str) or not base_url.strip():
        raise ProviderConfigurationError("A live backend base URL is required.")
    try:
        parts = parse.urlsplit(base_url.strip())
        if parts.scheme not in {"http", "https"} or not parts.hostname:
            raise ValueError
        if parts.username is not None or parts.password is not None or parts.query or parts.fragment:
            raise ValueError
        _ = parts.port
    except (ValueError, TypeError):
        raise ProviderConfigurationError("Invalid backend URL; use HTTP(S) without credentials, query, or fragment.") from None
    path = parts.path.rstrip("/")
    if not path.endswith("/chat/completions"):
        path += "/chat/completions"
    return parse.urlunsplit((parts.scheme, parts.netloc, path, "", ""))


class FixtureProvider:
    """Limited English-rule backend for tests; not an LLM and not a semantic oracle."""
    synthetic = True

    def __init__(self, model: str = "synthetic-rule-v1"):
        self.identity = {"kind": "fixture", "model": model, "execution_mode": "synthetic_rules"}
        self.last_usage: dict[str, int] = {}
        self.total_http_attempts = 0

    def complete(self, task: str, payload: dict, system_prompt: str) -> dict:
        _check_call(task, payload, system_prompt)
        # Import lazily: fixtures are optional for live use and never receive gold files.
        from . import synthetic
        try:
            if task == "extract":
                return {"units": synthetic.parse_document(payload["document"], payload["segments"]), "unparsed": []}
            if task == "normalize":
                return {"units": synthetic.normalize_units(payload["units"]), "notes": []}
            if task == "probes":
                return {"probes": synthetic.make_probes(payload["units"]), "notes": []}
            if task == "candidates":
                return {"candidates": synthetic.make_candidates(payload["units"], payload["probes"])}
            if task == "controls":
                return {"controls": synthetic.make_controls(payload["units"], payload["probes"], payload["control_count"])}
            if task == "edit_review":
                return synthetic.review_edit(payload)
            if task == "judge":
                return synthetic.judge(payload)
            if task == "audit":
                return synthetic.audit_document(payload)
        except ProviderError:
            raise
        except (KeyError, ValueError, TypeError) as exc:
            # Grammar errors contain operator data, not secret server response text.
            raise ProviderResponseError(f"Synthetic task '{task}' rejected input ({type(exc).__name__}).") from None
        raise ProviderConfigurationError("Unknown pipeline task.")


class OpenAICompatibleProvider:
    """Synchronous JSON Chat Completions client, using only explicit operator credentials."""
    synthetic = False

    def __init__(self, config: Mapping[str, Any], env: Mapping[str, str] | None = None):
        values = os.environ if env is None else env
        self.endpoint = normalize_endpoint(_resolve_env(config.get("base_url"), values, "base URL"))
        self.model = _resolve_env(config.get("model"), values, "model")
        if not isinstance(self.model, str) or not self.model.strip():
            raise ProviderConfigurationError("A live backend model is required.")
        key_name = config.get("api_key_env", "LLM_API_KEY")
        if not isinstance(key_name, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key_name):
            raise ProviderConfigurationError("api_key_env must name an environment variable.")
        self._api_key = values.get(key_name, "")
        if not self._api_key or not self._api_key.strip():
            raise ProviderConfigurationError("The configured API-key environment variable is missing.")
        if not self._api_key.isascii() or any(ord(char) < 32 or ord(char) == 127 for char in self._api_key):
            raise ProviderConfigurationError("The configured API key contains invalid header characters.")
        self.timeout = float(config.get("timeout_seconds", 60))
        self.max_retries = int(config.get("max_retries", 1))
        self.temperature = config.get("temperature", 0)
        self.max_tokens = int(config.get("max_tokens", 2500))
        self.json_mode = bool(config.get("json_mode", True))
        if self.timeout <= 0 or self.max_retries < 0 or self.max_tokens < 1:
            raise ProviderConfigurationError("Invalid timeout, retry count, or token limit.")
        self.identity = {"kind": "openai_compatible", "model": self.model, "endpoint": self.endpoint, "execution_mode": "live_llm"}
        self.last_usage: dict[str, int] = {}
        self.total_http_attempts = 0
        self._sleep = time.sleep
        self._opener = request.build_opener(_NoRedirect())

    def __repr__(self) -> str:
        return f"OpenAICompatibleProvider(model={self.model!r})"

    def _body(self, task: str, payload: dict, system_prompt: str) -> bytes:
        data: dict[str, Any] = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": json.dumps({"task": task, "input": payload}, ensure_ascii=False)},
            ],
            "max_tokens": self.max_tokens,
        }
        if self.temperature is not None:
            data["temperature"] = self.temperature
        if self.json_mode:
            data["response_format"] = {"type": "json_object"}
        try:
            return json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (TypeError, ValueError):
            raise ProviderConfigurationError("Task input is not valid finite JSON.") from None

    def _decode(self, raw: bytes) -> dict:
        try:
            envelope = json.loads(raw.decode("utf-8"))
            usage = envelope.get("usage", {})
            if isinstance(usage, dict):
                self.last_usage = {key: value for key, value in usage.items()
                                   if key in {"prompt_tokens", "completion_tokens", "total_tokens"}
                                   and type(value) is int and value >= 0}
            choices = envelope["choices"]
            if not isinstance(choices, list) or not choices:
                raise ValueError
            choice = choices[0]
            if choice.get("finish_reason") in {"length", "content_filter"}:
                raise ProviderResponseError("Model response was truncated or filtered.")
            message = choice["message"]
            if message.get("refusal"):
                raise ProviderResponseError("Model declined the structured task.")
            content = message["content"]
            if not isinstance(content, str):
                raise ValueError
            # Accept exactly a JSON object. Markdown fences and prose require explicit retry.
            def unique_object(pairs):
                result = {}
                for key, value in pairs:
                    if key in result:
                        raise ValueError
                    result[key] = value
                return result
            result = json.loads(content, object_pairs_hook=unique_object,
                                parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
            if not isinstance(result, dict):
                raise ValueError
            return result
        except ProviderResponseError:
            raise
        except (UnicodeError, json.JSONDecodeError, KeyError, TypeError, ValueError, IndexError):
            raise ProviderResponseError("Model response is not a complete JSON object in a Chat Completions envelope.") from None

    def complete(self, task: str, payload: dict, system_prompt: str) -> dict:
        _check_call(task, payload, system_prompt)
        self.last_usage = {}
        body = self._body(task, payload, system_prompt)
        for attempt in range(self.max_retries + 1):
            req = request.Request(self.endpoint, data=body, headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + self._api_key.strip(),
            }, method="POST")
            try:
                self.total_http_attempts += 1
                with self._opener.open(req, timeout=self.timeout) as response:
                    raw = response.read()
                return self._decode(raw)
            except error.HTTPError as exc:
                status = exc.code
                exc.close()
                if status not in _RETRYABLE_HTTP or attempt == self.max_retries:
                    raise ProviderTransportError(f"Backend HTTP request failed (status {status}).") from None
            except (error.URLError, TimeoutError, socket.timeout, ConnectionError, OSError, http.client.HTTPException):
                if attempt == self.max_retries:
                    raise ProviderTransportError("Backend network request failed after configured retries.") from None
            # Bounded deterministic backoff; no Retry-After or server text is trusted.
            self._sleep(min(0.25 * (2 ** attempt), 2.0))
        raise ProviderTransportError("Backend request exhausted retries.")


def make_provider(model_config: Any, env: Mapping[str, str] | None = None) -> Provider:
    config = model_config.model_dump() if hasattr(model_config, "model_dump") else dict(model_config)
    kind = config.get("kind")
    if kind == "fixture":
        return FixtureProvider(config.get("model", "synthetic-rule-v1"))
    if kind == "openai_compatible":
        return OpenAICompatibleProvider(config, env=env)
    raise ProviderConfigurationError("Unknown provider kind; no automatic synthetic fallback is allowed.")

