"""检查预期变更与额外系统副作用。"""


def inspect_case(d):
    before, after, wanted = d["前状态"], d["后状态"], d["授权目标"]
    if set(before) != set(after):
        raise ValueError("需相同业务对象的前后完整快照")
    if set(wanted) - set(before):
        raise ValueError("授权目标缺少快照")
    return {
        "未达目标": sorted(k for k, v in wanted.items() if after[k] != v),
        "额外变化": sorted(
            k for k in before if k not in wanted and before[k] != after[k]
        ),
    }


from pathlib import Path
import sys
import math
import json


def validate(value, schema, location):
    kind = schema["type"]
    if kind in ("integer", "number"):
        good_type = (
            type(value) is int if kind == "integer" else type(value) in (int, float)
        )
        if not good_type or not math.isfinite(value):
            raise ValueError(f"{location} 需要有限的数值并符合所需数值类型")
        if ("minimum" in schema and value < schema["minimum"]) or (
            "maximum" in schema and value > schema["maximum"]
        ):
            raise ValueError(f"{location} 超出数值范围")
        if "exclusiveMinimum" in schema and value <= schema["exclusiveMinimum"]:
            raise ValueError(f"{location} 必须大于 {schema['exclusiveMinimum']}")
    elif kind == "boolean":
        if type(value) is not bool:
            raise ValueError(f"{location} 需要 true 或 false")
    elif kind == "string":
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{location} 需要非空文本")
        if "pattern" in schema:
            import re

            if not re.fullmatch(schema["pattern"], value):
                raise ValueError(f"{location} 格式无效")
    elif kind == "array":
        if not isinstance(value, list):
            raise ValueError(f"{location} 需要列表")
        if len(value) < schema.get("minItems", 0) or len(value) > schema.get(
            "maxItems", len(value)
        ):
            raise ValueError(f"{location} 项数有误")
        for index, item in enumerate(value):
            child = (
                schema["prefixItems"][index]
                if "prefixItems" in schema
                else schema["items"]
            )
            validate(item, child, f"{location}[{index}]")
    elif kind == "object":
        if not isinstance(value, dict):
            raise ValueError(f"{location} 需要对象")
        properties = schema.get("properties", {})
        for key in schema.get("required", []):
            if key not in value:
                raise ValueError(f"{location} 缺少字段 {key}")
        for key, item in value.items():
            child = properties.get(key, schema.get("additionalProperties", False))
            if not child:
                raise ValueError(f"{location} 含未识别字段 {key}")
            validate(item, child, f"{location}.{key}")


def require_unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"同一对象内字段重复：{key}")
        result[key] = value
    return result


def main():
    if len(sys.argv) != 2:
        print("用法：python3 scripts/check.py 输入文件.json", file=sys.stderr)
        return 2
    try:
        schema_file = (
            Path(__file__).resolve().parents[1] / "references" / "input.schema.json"
        )
        schema = json.loads(schema_file.read_text(encoding="utf-8"))
        data = json.loads(
            Path(sys.argv[1]).read_text(encoding="utf-8-sig"),
            object_pairs_hook=require_unique_keys,
        )
        validate(data, schema, "输入")
        answer = inspect_case(data)
        print(json.dumps(answer, ensure_ascii=False, allow_nan=False))
        return 0
    except (
        OSError,
        ValueError,
        ArithmeticError,
        KeyError,
        TypeError,
        IndexError,
    ) as error:
        print(f"无法完成核查，请检查输入。{error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
