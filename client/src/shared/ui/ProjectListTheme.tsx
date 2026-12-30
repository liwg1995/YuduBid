import useCSSVarCls from 'antd/es/config-provider/hooks/useCSSVarCls';
import useDropdownStyle from 'antd/es/dropdown/style';
import useEmptyStyle from 'antd/es/empty/style';
import useInputStyle, { useSharedStyle } from 'antd/es/input/style';
import usePaginationStyle from 'antd/es/pagination/style';
import useSelectStyle from 'antd/es/select/style';
import useSpinStyle from 'antd/es/spin/style';
import useTableStyle from 'antd/es/table/style';
import useTooltipStyle from 'antd/es/tooltip/style';
import EnterpriseUiProvider from './EnterpriseUiProvider';

// 集中使用 Ant Design 6 的样式入口，保持与真实控件相同的变量作用域。
// 不创建隐藏的表格、输入框或弹层，也不触发它们的布局测量和事件监听。
function ListControlStyles() {
  useSharedStyle('ant-input');
  useInputStyle('ant-input', useCSSVarCls('ant-input'));
  useTableStyle('ant-table', useCSSVarCls('ant-table'));
  useSpinStyle('ant-spin');
  useEmptyStyle('ant-empty');
  useDropdownStyle('ant-dropdown', useCSSVarCls('ant-dropdown'));
  useSelectStyle('ant-select', useCSSVarCls('ant-select'));
  useTooltipStyle('ant-tooltip', useCSSVarCls('ant-tooltip'));
  usePaginationStyle('ant-pagination');
  return null;
}

export default function ProjectListTheme() {
  return <EnterpriseUiProvider><ListControlStyles /></EnterpriseUiProvider>;
}
