# 设计参考

本包的中文协作说明、专项程序和练习数据为本次独立编写。下面的资料用于理解业务问题；包内没有分发该资料的程序、提示词、示例数据、图标或模型。

[公开功能参考](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html)

本包实现的可复算环节是「Avro 平坦记录中新增字段的默认值检查」。仅定位新增字段缺少 reader 默认值。别名、类型、联合类型和默认值合法性另验；本结果不足以单独判兼容。
