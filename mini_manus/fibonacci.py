# fibonacci.py
# 斐波那契数列实现：递归和迭代两种方式


def fib_recursive(n):
    """
    递归方式计算斐波那契数列第n项
    时间复杂度: O(2^n)
    空间复杂度: O(n)
    """
    if n < 0:
        raise ValueError("n must be non-negative")
    if n == 0:
        return 0
    elif n == 1:
        return 1
    else:
        return fib_recursive(n-1) + fib_recursive(n-2)


def fib_iterative(n):
    """
    迭代方式计算斐波那契数列第n项
    时间复杂度: O(n)
    空间复杂度: O(1)
    """
    if n < 0:
        raise ValueError("n must be non-negative")
    if n == 0:
        return 0
    elif n == 1:
        return 1
    
    a, b = 0, 1
    for _ in range(2, n + 1):
        a, b = b, a + b
    return b


# 测试代码
if __name__ == "__main__":
    # 测试前10个斐波那契数
    test_values = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    
    print("斐波那契数列前11项（n=0到10）:")
    print("n\t递归\t迭代")
    print("-" * 20)
    
    for n in test_values:
        rec_result = fib_recursive(n)
        iter_result = fib_iterative(n)
        print(f"{n}\t{rec_result}\t{iter_result}")
    
    # 验证两种方法结果是否一致
    print("\n验证结果一致性:")
    all_match = True
    for n in range(21):  # 测试前21项
        if fib_recursive(n) != fib_iterative(n):
            print(f"不一致: n={n}, 递归={fib_recursive(n)}, 迭代={fib_iterative(n)}")
            all_match = False
    
    if all_match:
        print("✓ 所有测试用例结果一致")
    else:
        print("✗ 发现不一致的结果")
    
    # 性能对比（可选）
    import time
    print("\n性能对比（计算第35项）:")
    
    # 测试递归性能（注意：n=35时递归会较慢）
    start_time = time.time()
    result_rec = fib_recursive(35)
    rec_time = time.time() - start_time
    
    # 测试迭代性能
    start_time = time.time()
    result_iter = fib_iterative(35)
    iter_time = time.time() - start_time
    
    print(f"递归方式: {result_rec}, 耗时: {rec_time:.4f}秒")
    print(f"迭代方式: {result_iter}, 耗时: {iter_time:.4f}秒")
    print(f"迭代比递归快 {rec_time/iter_time:.1f} 倍")
