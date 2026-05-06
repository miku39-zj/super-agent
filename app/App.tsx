import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from './Button.tsx';

interface Task {
  id: string;
  text: string;
  completed: boolean;
  createdAt: Date;
}

const App: React.FC = () => {
  const [tasks, setTasks] = useState<Task[]>(() => {
    // 从 localStorage 加载任务
    const savedTasks = localStorage.getItem('todoTasks');
    if (savedTasks) {
      try {
        const parsed = JSON.parse(savedTasks);
        return parsed.map((task: any) => ({
          ...task,
          createdAt: new Date(task.createdAt)
        }));
      } catch (e) {
        return [];
      }
    }
    return [];
  });
  
  const [newTaskText, setNewTaskText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  
  // 保存到 localStorage
  useEffect(() => {
    localStorage.setItem('todoTasks', JSON.stringify(tasks));
  }, [tasks]);
  
  const addTask = () => {
    if (newTaskText.trim() === '') return;
    
    const newTask: Task = {
      id: Date.now().toString(),
      text: newTaskText.trim(),
      completed: false,
      createdAt: new Date()
    };
    
    setTasks([newTask, ...tasks]);
    setNewTaskText('');
  };
  
  const toggleTask = (id: string) => {
    setTasks(tasks.map(task => 
      task.id === id ? { ...task, completed: !task.completed } : task
    ));
  };
  
  const deleteTask = (id: string) => {
    setTasks(tasks.filter(task => task.id !== id));
  };
  
  const startEditing = (task: Task) => {
    setEditingId(task.id);
    setEditText(task.text);
  };
  
  const saveEdit = () => {
    if (editText.trim() === '') return;
    
    setTasks(tasks.map(task => 
      task.id === editingId ? { ...task, text: editText.trim() } : task
    ));
    
    setEditingId(null);
    setEditText('');
  };
  
  const cancelEdit = () => {
    setEditingId(null);
    setEditText('');
  };
  
  const completedCount = tasks.filter(task => task.completed).length;
  
  return (
    <div className="container">
      <div className="header">
        <h1>📝 待办清单</h1>
      </div>
      
      <div className="input-group">
        <input
          type="text"
          value={newTaskText}
          onChange={(e) => setNewTaskText(e.target.value)}
          placeholder="输入新任务..."
          onKeyPress={(e) => e.key === 'Enter' && addTask()}
        />
        <Button 
          variant="primary" 
          onClick={addTask}
          disabled={!newTaskText.trim()}
        >
          添加
        </Button>
      </div>
      
      <div className="task-list">
        {tasks.length === 0 ? (
          <div className="empty-state">
            <p>✨ 还没有任务，添加第一个任务开始吧！</p>
          </div>
        ) : (
          tasks.map(task => (
            <div 
              key={task.id} 
              className={`task-item ${task.completed ? 'completed' : ''}`}
            >
              <input
                type="checkbox"
                className="task-checkbox"
                checked={task.completed}
                onChange={() => toggleTask(task.id)}
              />
              {editingId === task.id ? (
                <div style={{ flex: 1, display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    className="task-text"
                    style={{ flex: 1 }}
                    autoFocus
                    onKeyPress={(e) => e.key === 'Enter' && saveEdit()}
                  />
                  <Button variant="success" size="sm" onClick={saveEdit}>✓</Button>
                  <Button variant="secondary" size="sm" onClick={cancelEdit}>✕</Button>
                </div>
              ) : (
                <>
                  <span className="task-text">{task.text}</span>
                  <div className="task-actions">
                    <Button 
                      variant="secondary" 
                      size="sm" 
                      onClick={() => startEditing(task)}
                      className="edit-btn"
                    >
                      ✏️
                    </Button>
                    <Button 
                      variant="danger" 
                      size="sm" 
                      onClick={() => deleteTask(task.id)}
                      className="delete-btn"
                    >
                      🗑️
                    </Button>
                  </div>
                </>
              )}
            </div>
          ))
        )}
      </div>
      
      <div className="stats">
        <span>{completedCount} / {tasks.length} 已完成</span>
        <span>{tasks.length} 个任务</span>
      </div>
    </div>
  );
};

// 渲染应用
const root = createRoot(document.getElementById('root')!);
root.render(<App />);