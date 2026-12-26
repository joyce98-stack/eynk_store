from django.db import migrations


def update_kitchen_categories(apps, schema_editor):
    Category = apps.get_model('shop', 'Category')
    Product = apps.get_model('shop', 'Product')
    names = ('Kitchenware', 'Accessories', 'Equipment', 'Kitchen Electronics')
    categories = {}
    for index, name in enumerate(names):
        category, _ = Category.objects.get_or_create(
            slug=name.lower().replace(' ', '-'),
            defaults={'name': name, 'sort_order': index},
        )
        categories[name] = category

    mapping = {
        'Bakeware': 'Kitchenware',
        'Decorating': 'Accessories',
        'Tools': 'Accessories',
    }
    for product in Product.objects.all().iterator():
        category_name = mapping.get(product.category, product.category)
        if category_name not in categories:
            category_name = 'Equipment'
        product.category = category_name
        product.category_ref_id = categories[category_name].pk
        product.save(update_fields=['category', 'category_ref'])

    Category.objects.filter(name__in=mapping.keys()).update(is_active=False)


class Migration(migrations.Migration):
    dependencies = [('shop', '0004_category_deliveryzone_storesettings_customer_user_and_more')]

    operations = [migrations.RunPython(update_kitchen_categories, migrations.RunPython.noop)]
