const modes=['read','workspace','full'];
function permissionMode(value='workspace'){if(!modes.includes(value))throw Error('操作权限无效。');return value;}
function assertWritable(mode){if(permissionMode(mode)==='read')throw Error('当前为只读讨论，不能修改文件、运行脚本或委派开发。请在输入区切换操作权限。');}
function assertPermissionEnvironment(mode,runtime='native'){permissionMode(mode);if(!['native','docker'].includes(runtime))throw Error('操作权限不支持该执行环境。');}

module.exports={permissionMode,assertWritable,assertPermissionEnvironment};
