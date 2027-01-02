"""Compare the SRS boundary and entity tables with the reviewed baseline."""
from sdd_content import display_value
from srs_requirements import interface_scope


def object_tables(baseline):
    external, internal = [], []
    for item in baseline.get('interfaces', []):
        row = [item['id'], item['name']]
        if interface_scope(item) == 'external':
            external.append(row + [
                item.get('kind', '') + '；' + item.get('protocol', ''),
                display_value(item.get('request')) + ' / ' + display_value(item.get('response')),
                item.get('error_handling', ''),
            ])
        else:
            internal.append(row + [
                item.get('from', '') + '→' + item.get('to', ''), item.get('error_handling', ''),
            ])
    entities = [
        [item['id'], item['name'], item.get('description', ''),
         ', '.join(field['name'] for field in item.get('fields', []))]
        for item in baseline.get('data_entities', [])
    ]
    return {
        ('3.3', ('接口标识', '名称', '类型/协议', '输入输出', '异常约束')): external,
        ('3.4', ('接口标识', '接口名称', '交互实体', '约束')): internal,
        ('3.5', ('实体标识', '数据实体', '说明', '关键字段')): entities,
    }
