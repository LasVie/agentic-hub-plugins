"""单件允许朝向与箱内净尺寸比较。"""


def inspect_case(d):
    box = d["内尺寸"]
    if len(box) != 3 or min(box) <= 0:
        raise ValueError("内尺寸须为三个正数")
    for size in d["允许朝向尺寸"]:
        if len(size) != 3 or min(size) <= 0:
            raise ValueError("朝向尺寸无效")
        if all(a <= b for a, b in zip(size, box)):
            return "可容纳"
    return "无法容纳"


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
